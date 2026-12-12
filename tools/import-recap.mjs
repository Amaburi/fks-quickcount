import { readFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { decodeCheckpoint } from '../server/checkpoint-format.js'
import { readCheckpoint } from '../server/checkpoint.js'
import { connectMongo, organization, transactionOptions } from '../server/mongo.js'

async function postgresSnapshot() {
  if (!process.env.SOURCE_DATABASE_URL) throw new Error('Isi SOURCE_DATABASE_URL untuk PostgreSQL lama.')
  const { default: pg } = await import('pg')
  const client = new pg.Client({ connectionString: process.env.SOURCE_DATABASE_URL, connectionTimeoutMillis: 10000 })
  await client.connect()
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const groups = await client.query(`
      SELECT id, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at, recap
      FROM public.organizations ORDER BY id
    `)
    const requests = await client.query('SELECT id, fingerprint FROM public.recap_requests ORDER BY id')
    await client.query('COMMIT')
    return { organizations: groups.rows, recap_requests: requests.rows }
  } finally { await client.end() }
}

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
function convert({ id, created_at, recap }) {
  if (!uuid.test(id) || !Number.isFinite(Date.parse(created_at)) || !recap?.title ||
      !Array.isArray(recap.entries) || !recap.candidates?.length ||
      recap.candidates.some(c => !uuid.test(c.id) || !c.name)) throw new Error('Ormawa atau paslon rusak.')
  const counts = new Map(recap.candidates.map(c => [c.id, 0]))
  if (counts.size !== recap.candidates.length) throw new Error('ID paslon ganda.')
  counts.set('invalid', 0)
  const entries = new Map()
  for (const e of recap.entries) {
    if (!uuid.test(e.id) || !counts.has(e.target) || ![1, -1].includes(e.delta) || entries.has(e.id)) {
      throw new Error('Riwayat suara rusak.')
    }
    if (e.reverses) {
      const original = entries.get(e.reverses)
      if (!original || original.reverses || original.target !== e.target || original.delta !== -e.delta) {
        throw new Error('Riwayat koreksi rusak.')
      }
      entries.set(e.reverses, null)
    }
    entries.set(e.id, e)
    counts.set(e.target, counts.get(e.target) + e.delta)
    if (counts.get(e.target) < 0) throw new Error('Jumlah suara negatif.')
  }
  return organization(id, created_at, recap)
}

async function main() {
  const source = process.argv[2]
  if (!source) throw new Error('Gunakan --postgres atau path file checkpoint .json.gz.')
  const data = source === '--postgres' ? await postgresSnapshot() : (await decodeCheckpoint(await readFile(source))).data
  const groups = data.organizations.map(convert)
  const requests = data.recap_requests.map(({ id, fingerprint }) => {
    if (!uuid.test(id) || !/^[0-9a-f]{64}$/.test(fingerprint)) throw new Error('ID transaksi atau fingerprint rusak.')
    return { _id: id, fingerprint }
  })
  if (!groups.length) throw new Error('Sumber kosong. Untuk acara baru jalankan aplikasi langsung.')
  const db = await connectMongo()
  try {
    await db.client.withSession(session => session.withTransaction(async () => {
      for (const name of ['organizations', 'recap_requests', 'operator_sessions']) {
        if (await db.collection(name).findOne({}, { session, projection: { _id: 1 } })) {
          throw new Error('Impor ditolak. Gunakan database FKS tujuan yang kosong.')
        }
      }
      await db.collection('organizations').insertMany(groups, { session })
      if (requests.length) await db.collection('recap_requests').insertMany(requests, { session })
    }, transactionOptions))
    const copy = await readCheckpoint(db)
    for (const rows of Object.values(data)) rows.sort((a, b) => a.id.localeCompare(b.id))
    if (!isDeepStrictEqual(data, copy.data)) throw new Error('Impor tersimpan, tetapi verifikasi berbeda. Periksa tujuan sebelum beralih.')
    console.log('Impor terverifikasi.', groups.length, 'ormawa,', requests.length, 'ID transaksi,', groups.reduce((n, g) => n + g.total, 0), 'suara.')
  } finally { await db.client.close() }
}
main().catch(error => {
  console.error(error.constructor === Error && !error.message.includes('://') ? error.message : 'Impor gagal. Periksa koneksi dan data.', error.code || '')
  process.exitCode = 1
})
