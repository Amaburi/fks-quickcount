export const invalidId = 'invalid'

export function summarize(recap) {
  const counts = Object.fromEntries([...recap.candidates.map(({ id }) => id), invalidId].map(id => [id, 0]))
  const reversed = new Set(recap.entries.map(entry => entry.reverses).filter(Boolean))
  for (const entry of recap.entries) counts[entry.target] += entry.delta
  const valid = recap.candidates.reduce((sum, { id }) => sum + counts[id], 0)
  const invalid = counts[invalidId]
  return { counts, valid, invalid, total: valid + invalid, undoable: recap.entries.findLast(entry => !entry.reverses && !reversed.has(entry.id) && counts[entry.target] - entry.delta >= 0) }
}

export function applyAction(recap, action, summary = summarize(recap)) {
  if (recap.closedAt) return recap

  const { counts, total, undoable } = summary
  if (action.type === 'close') return total ? { ...recap, closedAt: new Date().toISOString() } : recap

  const entry = { id: crypto.randomUUID(), time: new Date().toISOString() }
  if (action.type === 'undo' && undoable) {
    Object.assign(entry, { target: undoable.target, delta: -undoable.delta, reverses: undoable.id })
  } else if (action.type === 'count' && typeof action.target === 'string' && Object.hasOwn(counts, action.target) &&
    [1, -1].includes(action.delta) && counts[action.target] + action.delta >= 0) {
    Object.assign(entry, { target: action.target, delta: action.delta })
  } else {
    return recap
  }

  return { ...recap, entries: [...recap.entries, entry] }
}

export const number = new Intl.NumberFormat('id-ID')
const percentage = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 })
export const formatPercent = (count, total) => total ? percentage.format(count * 100 / total) + '%' : '–'
export const time = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
export const order = index => String(index + 1).padStart(2, '0')

export function exportRecap(recap, summary) {
  const csvCell = value => {
    if (typeof value === 'number') return String(value)
    const string = String(value)
    const safe = /^[\s]*[=+\-@]|^[\t\r\n]/.test(string) ? "'" + string : string
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  const rows = [
    ['Pemilihan', recap.title],
    ['Status', recap.closedAt ? 'Rekap selesai' : 'Rekap sementara'],
    ['No. urut', 'Pilihan', 'Jumlah suara', 'Persentase suara sah'],
    ...recap.candidates.map(({ name, id }, index) => [order(index), name, summary.counts[id], formatPercent(summary.counts[id], summary.valid)]),
    ['', 'Suara sah', summary.valid],
    ['', 'Suara tidak sah', summary.invalid],
    ['', 'Total dihitung', summary.total],
  ]
  const url = URL.createObjectURL(new Blob(['\uFEFF', rows.map(row => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  const slug = recap.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  link.download = 'rekap-suara-' + (slug || 'fks') + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
