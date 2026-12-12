import { createHash } from 'node:crypto'
import { gunzip, gzip } from 'node:zlib'
import { promisify } from 'node:util'

export const compress = promisify(gzip)
const decompress = promisify(gunzip)
export const digest = bytes => createHash('sha256').update(bytes).digest('hex')
export const format = 'fks-recap-v1'

export async function decodeCheckpoint(bytes) {
  const { version, checksum, snapshotAt, data } = JSON.parse(await decompress(bytes))
  if (version !== format || !Array.isArray(data?.organizations) || !Array.isArray(data?.recap_requests) ||
      !Number.isFinite(Date.parse(snapshotAt)) || digest(JSON.stringify(data)) !== checksum) {
    throw new Error('Format atau checksum checkpoint tidak valid.')
  }
  return { snapshotAt, checksum, data }
}
