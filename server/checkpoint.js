import { timingSafeEqual } from 'node:crypto'
import { compress, digest, format } from './checkpoint-format.js'
import { transactionOptions } from './mongo.js'

export async function readCheckpoint(db) {
  return db.client.withSession(session => session.withTransaction(async () => {
    const snapshotAt = new Date()
    const groups = await db.collection('organizations').find({}, { session }).sort({ _id: 1 }).toArray()
    const requests = await db.collection('recap_requests').find({}, { session }).sort({ _id: 1 }).toArray()
    const data = {
      organizations: groups.map(({ _id, created_at, recap }) => ({ id: _id, created_at, recap })),
      recap_requests: requests.map(({ _id, fingerprint }) => ({ id: _id, fingerprint })),
    }
    return { snapshotAt, data, checksum: digest(JSON.stringify(data)) }
  }, transactionOptions))
}

export const encodeCheckpoint = snapshot => compress(JSON.stringify({ version: format, ...snapshot }))

export function registerCheckpoint(app, db) {
  const token = process.env.BACKUP_READ_TOKEN
  if (!token) return
  if (Buffer.byteLength(token) < 32) {
    console.error('Endpoint checkpoint nonaktif: BACKUP_READ_TOKEN perlu minimal 32 byte.')
    return
  }
  const expected = Buffer.from(digest('Bearer ' + token), 'hex')
  app.get('/api/checkpoints/latest', async (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    const actual = Buffer.from(digest(req.get('authorization') || ''), 'hex')
    if (!timingSafeEqual(actual, expected)) return res.sendStatus(401)

    const { snapshotAt, data, checksum } = await readCheckpoint(db)
    const etag = '"' + checksum + '"'
    res.set('ETag', etag)
    if (req.get('if-none-match') === etag) return res.status(304).end()
    const bytes = await encodeCheckpoint({ snapshotAt, checksum, data })
    res.type('application/gzip').send(bytes)
  })
}
