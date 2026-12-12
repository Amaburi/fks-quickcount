import { spawn } from 'node:child_process'
import { readCheckpoint, encodeCheckpoint } from './checkpoint.js'

function upload(bytes, key, env) {
  const remote = 'archive:' + env.BACKUP_BUCKET + '/' + key
  const options = {
    RCLONE_CONFIG_ARCHIVE_TYPE: 's3',
    RCLONE_CONFIG_ARCHIVE_PROVIDER: 'Other',
    RCLONE_CONFIG_ARCHIVE_REGION: env.BACKUP_REGION,
    RCLONE_CONFIG_ARCHIVE_ENDPOINT: env.BACKUP_ENDPOINT,
    RCLONE_CONFIG_ARCHIVE_ACCESS_KEY_ID: env.BACKUP_ACCESS_KEY_ID,
    RCLONE_CONFIG_ARCHIVE_SECRET_ACCESS_KEY: env.BACKUP_SECRET_ACCESS_KEY,
    RCLONE_CONFIG_ARCHIVE_FORCE_PATH_STYLE: env.BACKUP_PATH_STYLE === 'true' ? 'true' : 'false',
    RCLONE_CONFIG_ARCHIVE_NO_CHECK_BUCKET: 'true',
    PATH: env.PATH,
  }
  return new Promise((resolve, reject) => {
    const child = spawn('rclone', ['rcat', remote, '--config', '/dev/null', '--size', String(bytes.length)],
      { env: options, timeout: 45000, stdio: ['pipe', 'ignore', 'ignore'] })
    child.on('error', reject)
    child.stdin.on('error', reject)
    child.on('close', code => code === 0 ? resolve() : reject(new Error('Upload checkpoint gagal.')))
    child.stdin.end(bytes)
  })
}

export function startAutomaticBackup(app, db) {
  const env = process.env
  const enabled = ['BUCKET', 'REGION', 'ENDPOINT', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY']
    .every(key => Boolean(env['BACKUP_' + key]?.trim()))
  const status = { state: enabled ? 'waiting' : 'disabled', savedAt: null }
  let previousChecksum
  let running = false
  let pending = false
  let dirty = true

  async function request() {
    if (!enabled) return
    if (running) { pending = true; return }
    running = true
    try {
      do {
        pending = false
        dirty = false
        const snapshot = await readCheckpoint(db)
        if (snapshot.checksum !== previousChecksum) {
          const stamp = snapshot.snapshotAt.toISOString().replace(/:/g, '-')
          const key = 'checkpoints/' + stamp + '-' + snapshot.checksum + '.json.gz'
          await upload(await encodeCheckpoint(snapshot), key, env)
          previousChecksum = snapshot.checksum
          status.savedAt = snapshot.snapshotAt.toISOString()
        }
        status.state = 'ok'
      } while (pending)
    } catch (error) {
      dirty = true
      status.state = 'error'
      console.error('Cadangan otomatis gagal. Akan dicoba lagi.', error.code || error.name)
    } finally { running = false }
  }

  app.get('/api/operator/backup/status', (_req, res) => res.json(status))
  app.get('/api/operator/backup/download', async (_req, res) => {
    const snapshot = await readCheckpoint(db)
    const stamp = snapshot.snapshotAt.toISOString().replace(/:/g, '-')
    const bytes = await encodeCheckpoint(snapshot)
    res.attachment('rekap-' + stamp + '.json.gz').type('application/gzip').send(bytes)
  })
  if (enabled) {
    void request()
    setInterval(() => { if (dirty) void request() }, 60_000).unref()
  }
  return {
    changed(immediate = false) {
      dirty = true
      if (immediate) void request()
    },
  }
}
