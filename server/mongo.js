import { MongoClient } from 'mongodb'
import { applyAction, summarize } from '../src/recap.js'

export function problem(status, message) {
  return Object.assign(new Error(message), { status })
}

export const transactionOptions = {
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  readPreference: 'primary',
}

export async function connectMongo() {
  const { MONGODB_URI, MONGODB_DB = 'fks_live_count' } = process.env
  if (!MONGODB_URI || !/^[a-zA-Z0-9_-]{1,38}$/.test(MONGODB_DB)) {
    throw new Error('Isi MONGODB_URI dan nama MONGODB_DB yang valid.')
  }
  const client = new MongoClient(MONGODB_URI, {
    maxPoolSize: 12, serverSelectionTimeoutMS: 6000, connectTimeoutMS: 6000,
    socketTimeoutMS: 30000, maxIdleTimeMS: 60000,
  })
  try {
    await client.connect()
    const db = client.db(MONGODB_DB)
    const hello = await db.command({ hello: 1 })
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('MongoDB perlu mendukung transaksi.')
    await db.collection('organizations').createIndex({ created_at: 1, _id: 1 })
    await db.collection('operator_sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
    try {
      await db.createCollection('recap_requests')
    } catch (error) {
      if (error.code !== 48) throw error
    }
    return db
  } catch (error) {
    await client.close()
    throw error
  }
}

export function organization(id, created_at, recap) {
  const { counts, total } = summarize(recap)
  const undoDepth = recap.entries.reduce((n, entry) => n + (entry.reverses ? -1 : 1), 0)
  return { _id: id, created_at, recap, counts, total, undoDepth }
}

export async function listRecaps(db, operator = false) {
  const projection = operator ? { 'recap.entries': { $slice: -6 } } : { 'recap.entries': 0 }
  const docs = await db.collection('organizations').find({}, { projection })
    .sort({ created_at: 1, _id: 1 }).toArray()
  return docs.map(({ _id, recap, counts, total, undoDepth }) => {
    const { title, candidates, closedAt } = recap
    const invalid = counts.invalid
    const view = { id: _id, title, candidates, closedAt, counts, valid: total - invalid, invalid, total }
    if (operator) {
      view.entries = recap.entries
      view.undoable = undoDepth > 0
    }
    return view
  })
}

export async function writeOnce(db, requestId, fingerprint, perform) {
  const requests = db.collection('recap_requests')
  const _id = requestId.toLowerCase()
  try {
    await db.client.withSession(session => session.withTransaction(async () => {
      await requests.insertOne({ _id, fingerprint }, { session })
      await perform(session)
    }, transactionOptions))
  } catch (error) {
    if (error.code !== 11000) throw error
    // A simultaneous retry can see a duplicate key only after its peer commits.
    const previous = await requests.findOne({ _id }, { readConcern: { level: 'majority' } })
    if (!previous) throw error
    if (previous.fingerprint !== fingerprint) throw problem(409, 'ID permintaan sudah dipakai.')
  }
}

export async function updateGroup(db, session, id, action, candidate) {
  const groups = db.collection('organizations')
  const filter = { _id: id.toLowerCase() }
  // Only undo needs history. Counts use the small, transactionally updated totals.
  const projection = action.type === 'undo' ? {} : { 'recap.entries': 0 }
  const doc = await groups.findOne(filter, { session, projection })
  if (!doc) throw problem(404, 'Ormawa tidak ditemukan.')
  const { recap, counts, total } = doc
  if (recap.closedAt) throw problem(409, 'Rekap ormawa ini sudah dikunci.')
  if (action.type === 'candidate') {
    if (recap.candidates.length >= 12) throw problem(400, 'Maksimal 12 pilihan per ormawa.')
    const added = candidate(action.candidate)
    await groups.updateOne(filter, {
      $push: { 'recap.candidates': added }, $set: { ['counts.' + added.id]: 0 },
    }, { session })
    return
  }
  if (!['count', 'undo', 'close'].includes(action.type)) throw problem(400, 'Aksi tidak dikenal.')
  recap.entries ??= []
  const summary = action.type === 'undo' ? summarize(recap) : { counts, total }
  const next = applyAction(recap, action, summary)
  if (next === recap) throw problem(409, 'Perubahan tidak dapat diterapkan pada rekap terbaru.')
  if (next.closedAt) {
    await groups.updateOne(filter, { $set: { 'recap.closedAt': next.closedAt } }, { session })
    return
  }
  const entry = next.entries.at(-1)
  await groups.updateOne(filter, {
    $push: { 'recap.entries': entry },
    $inc: { ['counts.' + entry.target]: entry.delta, total: entry.delta, undoDepth: entry.reverses ? -1 : 1 },
  }, { session })
}
