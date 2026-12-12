import { mkdir, open, rename, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { decodeCheckpoint } from '../server/checkpoint-format.js'

const { BACKUP_READ_TOKEN: token, BACKUP_APP_URL: origin } = process.env
const interval = Number(process.env.BACKUP_INTERVAL_SECONDS || 60)
if (!token || !origin || !Number.isInteger(interval) || interval < 5 || interval > 86400) {
  throw new Error('Isi BACKUP_APP_URL, BACKUP_READ_TOKEN, dan interval 5–86400 detik.')
}
const url = new URL('/api/checkpoints/latest', origin)
if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
  throw new Error('Gunakan HTTPS untuk backup jarak jauh.')
}
const folder = resolve(process.env.BACKUP_DIR || join(homedir(), 'fks-live-count-checkpoints'))
const once = process.argv.includes('--once')
await mkdir(folder, { recursive: true, mode: 0o700 })
let previous

async function save() {
  const headers = { Authorization: 'Bearer ' + token }
  if (previous) headers['If-None-Match'] = '"' + previous + '"'
  const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(60000) })
  if (response.status === 304 && previous) {
    console.log(new Date().toISOString(), 'Terhubung. Data masih sama dengan checkpoint terakhir.')
    return
  }
  if (response.status !== 200) throw new Error('HTTP ' + response.status)
  const bytes = Buffer.from(await response.arrayBuffer())
  const { checksum, snapshotAt, data } = await decodeCheckpoint(bytes)
  if (response.headers.get('etag') !== '"' + checksum + '"') throw new Error('Checksum respons berbeda.')
  const file = join(folder, new Date(snapshotAt).toISOString().replaceAll(':', '-') + '-' + randomUUID() + '.json.gz')
  const tmp = file + '.part'
  try {
    const handle = await open(tmp, 'wx', 0o600)
    try {
      await handle.writeFile(bytes)
      await handle.sync()
    } finally { await handle.close() }
    await rename(tmp, file)
    previous = checksum
    console.log(snapshotAt, data.organizations.length + ' ormawa, checkpoint tersimpan:', file)
  } finally { await rm(tmp, { force: true }) }
}

do {
  try { await save() } catch (error) {
    console.error(new Date().toISOString(), 'Checkpoint gagal:', error.message)
    if (once) process.exitCode = 1
  }
  if (!once) await wait(interval * 1000)
} while (!once)
