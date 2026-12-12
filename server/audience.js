import { listRecaps } from './mongo.js'

export function audienceFeed(db) {
  const viewers = new Set()
  let cached
  let freshUntil = 0
  let inFlight
  let revision = 0
  let timer

  function send(res, frame) {
    // A slow connection reconnects to a fresh snapshot instead of buffering a backlog.
    if (res.writableLength > 64 * 1024) res.destroy()
    else res.write(frame)
  }

  function broadcast(frame) {
    for (const res of viewers) send(res, frame)
  }

  async function refresh() {
    if (cached && Date.now() < freshUntil) return cached
    if (!inFlight) {
      inFlight = (async () => {
        const start = revision
        const groups = await listRecaps(db)
        const json = JSON.stringify({ groups })
        if (!cached || cached.json !== json) {
          const frame = 'data: ' + json + '\n\n'
          if (cached && viewers.size) {
            const previous = new Map(cached.groups.map(group => [group.id, group]))
            const updated = groups.filter(group => JSON.stringify(previous.get(group.id)) !== JSON.stringify(group))
            const sameOrder = groups.length === cached.groups.length &&
              groups.every((group, i) => cached.groups[i].id === group.id)
            broadcast(sameOrder ? 'event: update\ndata: ' + JSON.stringify(updated) + '\n\n' : frame)
          }
          cached = { groups, json, frame }
        }
        freshUntil = revision === start ? Date.now() + 1500 : 0
        return cached
      })().finally(() => { inFlight = null })
    }
    return inFlight
  }

  function sync() {
    if (!viewers.size) return
    refresh().catch(() => {
      for (const res of viewers) res.end()
    })
  }

  // Reconcile writes by other replicas and detect a lost database connection.
  setInterval(sync, 2000).unref()
  setInterval(() => broadcast(': keep-alive\n\n'), 15000).unref()

  return {
    changed() {
      revision++
      freshUntil = 0
      if (viewers.size && !timer) {
        timer = setTimeout(() => { timer = null; sync() }, 250)
      }
    },
    async latest(_req, res) {
      res.type('application/json').send((await refresh()).json)
    },
    async subscribe(_req, res) {
      const snapshot = await refresh()
      if (res.destroyed) return
      res.set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no',
      })
      res.write('retry: ' + (2500 + Math.floor(Math.random() * 3000)) + '\n' + snapshot.frame)
      viewers.add(res)
      res.once('close', () => viewers.delete(res))
    },
  }
}
