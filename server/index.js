import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { connectMongo, listRecaps, organization, problem, updateGroup, writeOnce } from './mongo.js'
import { audienceFeed } from './audience.js'
import { registerCheckpoint } from './checkpoint.js'
import { startAutomaticBackup } from './automatic-backup.js'
import { fileURLToPath } from 'node:url'
import { createHash, createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const { MONGODB_URI, OPERATOR_USERNAME, OPERATOR_PASSWORD, PORT = '3000', NODE_ENV } = process.env
if (!MONGODB_URI || !OPERATOR_USERNAME?.trim() || !OPERATOR_PASSWORD || OPERATOR_PASSWORD.length < 12 || OPERATOR_PASSWORD.length > 128 || OPERATOR_USERNAME.length > 80) {
  throw new Error('Set MONGODB_URI, OPERATOR_USERNAME, dan OPERATOR_PASSWORD (minimal 12 karakter).')
}
const production = NODE_ENV === 'production'
const db = await connectMongo().catch(error => {
  console.error('Koneksi MongoDB gagal. Periksa MONGODB_URI, izin database, replica set dan IP Access List.', error.code || error.name)
  process.exit(1)
})
const sessions = db.collection('operator_sessions')
const feed = audienceFeed(db)

const deriveKey = promisify(scrypt)
const salt = randomBytes(16)
const passwordHash = await deriveKey(OPERATOR_PASSWORD, salt, 64)
const sessionKey = createHash('sha256').update(JSON.stringify([OPERATOR_USERNAME, OPERATOR_PASSWORD])).digest()
const sessionHash = token => createHmac('sha256', sessionKey).update(token).digest('hex')
const cookie = production ? '__Host-fks_session' : 'fks_session'
const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: production, path: '/' }
const isUuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const clean = (value, maxLength) => typeof value === 'string' && value.trim().length <= maxLength ? value.trim() : ''

function candidate(value) {
  const leader = clean(value?.leader, 64)
  const deputy = clean(value?.deputy, 64)
  if (!leader || (value?.deputy != null && (typeof value.deputy !== 'string' || value.deputy.trim().length > 64))) throw problem(400, 'Isi nama calon. Maksimal 64 karakter per nama.')
  return { id: randomUUID(), name: deputy ? leader + ' & ' + deputy : leader }
}

const app = express()
app.disable('x-powered-by')
if (production) app.set('trust proxy', 1)
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' })
  next()
})

app.get('/health', async (_req, res) => {
  await db.command({ ping: 1 })
  res.json({ ok: true })
})

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (req.method !== 'POST') return next()
  const origin = req.get('origin')
  if (origin && origin !== req.protocol + '://' + req.get('host')) return next(problem(403, 'Asal permintaan ditolak.'))
  if (!req.is('application/json')) return next(problem(415, 'Permintaan harus dalam format JSON.'))
  next()
}, express.json({ limit: '12kb' }))

const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Terlalu banyak percobaan login. Coba kembali dalam 15 menit.' },
})

function readToken(req) {
  const prefix = cookie + '='
  const token = req.get('cookie')?.split(';').map(item => item.trim()).find(item => item.startsWith(prefix))?.slice(prefix.length)
  return token && /^[0-9a-f]{64}$/.test(token) ? sessionHash(token) : null
}

async function requireOperator(req, _res, next) {
  req.sessionHash = readToken(req)
  if (!req.sessionHash) throw problem(401, 'Masuk sebagai operator.')
  const session = await sessions.findOne({ _id: req.sessionHash, expiresAt: { $gt: new Date() } })
  if (!session) throw problem(401, 'Sesi berakhir. Masuk kembali sebagai operator.')
  next()
}

app.post('/api/operator/login', loginLimit, async (req, res) => {
  const { username, password } = req.body ?? {}
  const validInput = typeof password === 'string' && Buffer.byteLength(password) <= 512
  if (!validInput) throw problem(401, 'Username atau password salah.')
  const submitted = await deriveKey(password, salt, 64)
  if (!timingSafeEqual(submitted, passwordHash) || username !== OPERATOR_USERNAME) {
    throw problem(401, 'Username atau password salah.')
  }

  const token = randomBytes(32).toString('hex')
  const previous = readToken(req)
  if (previous) await sessions.deleteOne({ _id: previous })
  await sessions.insertOne({ _id: sessionHash(token), expiresAt: new Date(Date.now() + 12 * 3600000) })
  res.cookie(cookie, token, { ...cookieOptions, maxAge: 12 * 60 * 60 * 1000 }).json({ username: OPERATOR_USERNAME })
})

app.get('/api/recap', feed.latest)
app.get('/api/recap/stream', feed.subscribe)
registerCheckpoint(app, db)
app.use('/api/operator', requireOperator)
const backup = startAutomaticBackup(app, db)

app.post('/api/operator/logout', async (req, res) => {
  await sessions.deleteOne({ _id: req.sessionHash })
  res.clearCookie(cookie, cookieOptions).json({ ok: true })
})

app.get('/api/operator/recap', async (_req, res) => res.json({ groups: await listRecaps(db, true), username: OPERATOR_USERNAME }))

function parseWrite(req) {
  const { requestId, action } = req.body ?? {}
  if (!isUuid(requestId) || !action || typeof action !== 'object') throw problem(400, 'Permintaan tidak valid.')
  const hash = createHash('sha256').update(JSON.stringify([req.path, action])).digest('hex')
  return { requestId, action, hash }
}

app.post('/api/operator/groups', async (req, res) => {
  const { requestId, action, hash } = parseWrite(req)
  const title = clean(action.title, 80)
  if (!title || !Array.isArray(action.candidates) || action.candidates.length < 1 || action.candidates.length > 12) {
    throw problem(400, 'Isi nama ormawa dan 1–12 pilihan.')
  }
  const recap = { title, candidates: action.candidates.map(candidate), closedAt: null, entries: [] }
  const doc = organization(requestId.toLowerCase(), new Date().toISOString(), recap)
  await writeOnce(db, requestId, hash, session => db.collection('organizations').insertOne(doc, { session }))
  feed.changed()
  backup.changed()
  res.json({ ok: true })
})

app.post('/api/operator/groups/:id', async (req, res) => {
  const { id } = req.params
  if (!isUuid(id)) throw problem(404, 'Ormawa tidak ditemukan.')
  const { requestId, action, hash } = parseWrite(req)
  await writeOnce(db, requestId, hash, session => updateGroup(db, session, id, action, candidate))
  feed.changed()
  backup.changed(action.type === 'close')
  res.json({ ok: true })
})

app.use('/api', (_req, res) => res.status(404).json({ error: 'Rute tidak ditemukan.' }))
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
app.use(express.static(dist, { index: false }))
app.get(['/', '/operator'], (_req, res) => res.sendFile('index.html', { root: dist }))

app.use((error, _req, res, _next) => {
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500 ? error.status : 500
  if (status === 500) console.error('Request gagal:', error.code || error.name)
  const message = status === 500 ? 'Server sementara tidak bisa memproses rekap.' : error.type ? 'Format data tidak valid.' : error.message
  res.status(status).json({ error: message })
})

app.listen(Number(PORT), '0.0.0.0', () => console.log('FKS Live Count mendengarkan port ' + PORT))
