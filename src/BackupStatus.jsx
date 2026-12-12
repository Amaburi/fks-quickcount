import React, { useEffect, useState } from 'react'

export function BackupStatus() {
  const [info, setInfo] = useState(null)
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState('')
  async function download() {
    if (downloading) return
    setDownloading(true)
    setDownloadError('')
    try {
      const r = await fetch('/api/operator/backup/download', { cache: 'no-store', signal: AbortSignal.timeout(30000) })
      if (!r.ok || !r.headers.get('content-type')?.startsWith('application/gzip')) throw new Error()
      const url = URL.createObjectURL(await r.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = 'rekap-' + new Date().toISOString().replace(/:/g, '-') + '.json.gz'
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 30000)
    } catch {
      setDownloadError('Salinan belum terunduh. Periksa koneksi dan sesi login, lalu coba lagi.')
    } finally { setDownloading(false) }
  }
  useEffect(() => {
    let active = true
    let timer
    async function refresh() {
      try {
        const r = await fetch('/api/operator/backup/status', { cache: 'no-store', signal: AbortSignal.timeout(7000) })
        if (!r.ok) throw new Error()
        const status = await r.json()
        if (active) setInfo(status)
      } catch {
        if (active) setInfo({ state: 'offline' })
      } finally {
        if (active) timer = setTimeout(refresh, 10000)
      }
    }
    refresh()
    return () => { active = false; clearTimeout(timer) }
  }, [])
  if (!info) return null
  const saved = info.savedAt && new Date(info.savedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false }) + ' WIB'
  const label = {
    waiting: 'Menyiapkan cadangan pertama…',
    disabled: 'Cadangan otomatis belum aktif.',
    error: 'Cadangan otomatis tertunda. Sistem akan mencoba lagi.',
    offline: 'Status cadangan belum bisa diperiksa. Periksa koneksi.',
    ok: 'Cadangan otomatis aktif.',
  }[info.state]
  return <aside aria-label="Cadangan rekap" style={{padding: '0.65rem 0', overflowWrap: 'anywhere'}}>
    <span role="status">{label} {saved && 'Terakhir tersimpan ' + saved + '.'}</span>{' '}
    {info.state !== 'offline' && <button type="button" onClick={download} disabled={downloading}>{downloading ? 'Menyiapkan salinan…' : 'Unduh salinan rekap'}</button>}
    {downloadError && <p role="alert">{downloadError}</p>}
  </aside>
}
