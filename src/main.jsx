import { BackupStatus } from './BackupStatus.jsx'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { exportRecap, formatPercent, invalidId, number, order, time } from './recap.js'
import '@fontsource/barlow-condensed/latin-700.css'
import '@fontsource-variable/source-sans-3/wght.css'
import './style.css'

async function api(path, body) {
  const options = body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }
  const response = await fetch(path, { ...options, signal: AbortSignal.timeout(7000) })
  const data = await response.json()
  if (!response.ok) {
    throw Object.assign(new Error(data.error || 'Permintaan gagal.'), { status: response.status })
  }
  return data
}

function useRecaps(operator) {
  const [data, setData] = useState(null)
  const [connected, setConnected] = useState(null)
  const sequence = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++sequence.current
    try {
      const result = await api(operator ? '/api/operator/recap' : '/api/recap')
      if (request !== sequence.current) return
      setData(result)
      setConnected(true)
    } catch (error) {
      if (request !== sequence.current) return
      if (error.status === 401 && operator) {
        setData({ username: null, groups: [] })
        setConnected(true)
      } else {
        setConnected(false)
      }
    }
  }, [operator])
  useEffect(() => {
    if (!operator && window.EventSource) {
      let stream
      let reconnect
      function openStream() {
        stream = new EventSource('/api/recap/stream')
        stream.onmessage = event => {
          setData(JSON.parse(event.data))
          setConnected(true)
        }
        stream.addEventListener('update', event => {
          const changes = new Map(JSON.parse(event.data).map(group => [group.id, group]))
          setData(current => ({ groups: current.groups.map(group => changes.get(group.id) ?? group) }))
          setConnected(true)
        })
        stream.onerror = () => {
          setConnected(false)
          // Browsers stop retrying after some HTTP errors, including a failed cold start.
          if (stream.readyState === EventSource.CLOSED) {
            reconnect = setTimeout(openStream, 4000 + Math.random() * 4000)
          }
        }
      }
      openStream()
      return () => {
        clearTimeout(reconnect)
        stream.close()
      }
    }
    let active = true
    let timer
    async function poll() {
      await refresh()
      if (active) timer = setTimeout(poll, operator ? 2000 : 10000)
    }
    poll()
    return () => {
      active = false
      clearTimeout(timer)
      sequence.current++
    }
  }, [operator, refresh])
  return { data, connected, refresh }
}

function Topbar({ operator, username, logout }) {
  const [notice, setNotice] = useState('')
  const [isFullscreen, setIsFullscreen] = useState(Boolean(document.fullscreenElement))
  useEffect(() => {
    const sync = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      setNotice('Mode layar penuh tidak tersedia.')
    }
  }
  return <header className="topbar"><div className="topbar-inner">
    <div className="brand"><b className="brand-mark">FKS</b><span className="brand-name">Live Count</span></div>
    <div className="toolbar">
      {operator ? <>
        <a className="top-button" href="/" target="_blank" rel="noopener">Layar penonton</a>
        {username && <button className="top-button" onClick={logout}>Keluar</button>}
      </> : <button className="top-button" onClick={fullscreen} aria-pressed={isFullscreen}>{isFullscreen ? 'Keluar layar penuh' : 'Layar penuh'}</button>}
    </div>
  </div>{notice && <p className="feedback" role="alert">{notice}</p>}</header>
}

function GroupTotals({ group }) {
  return <div className="group-totals">
    <span><strong>{number.format(group.total)}</strong> dihitung</span>
    <span><strong>{number.format(group.valid)}</strong> sah</span>
    <span><strong>{number.format(group.invalid)}</strong> tidak sah</span>
  </div>
}

function GroupStatus({ group }) {
  return <span className={'status' + (group.closedAt ? ' finished' : group.total ? ' counting' : '')}>
    <i aria-hidden="true"></i>{group.closedAt ? 'Rekap selesai' : group.total ? 'Sedang dihitung' : 'Menunggu suara'}
  </span>
}

function Audience({ data, connected }) {
  const [selection, setSelection] = useState('')
  const groups = data?.groups ?? []
  const visible = selection ? groups.filter(group => group.id === selection) : groups
  return <div className="audience-shell">
    <Topbar />
    <main>
      <section className="hero audience-heading">
        <div><h1>Perolehan suara</h1>
          {data && <p className="board-caption">{groups.length} ormawa · Persentase dari suara sah per ormawa</p>}
        </div>
        {groups.length > 1 && <label className="filter">Tampilkan ormawa
          <select value={selection} onChange={event => setSelection(event.target.value)}>
            <option value="">Semua ormawa</option>
            {groups.map(group => <option key={group.id} value={group.id}>{group.title}</option>)}
          </select>
        </label>}
      </section>
      {connected === false && <p className="feedback" role="status">{data ? 'Koneksi terputus. Angka di bawah adalah rekap terakhir yang diterima.' : 'Rekap belum bisa dimuat. Mencoba menyambung kembali.'}</p>}
      {connected !== false && !data && <p role="status">Memuat rekap…</p>}
      {data && !data.groups.length && <p className="empty">Ormawa akan tampil setelah ditambahkan operator.</p>}
      <section className={'group-grid board' + (visible.length === 1 ? ' focused' : '')} aria-label="Rekap per ormawa">
        {visible.map(group => <article className="audience-group" key={group.id}>
          <div className="group-heading"><h2>{group.title}</h2></div>
          <div className="audience-results">
            {group.candidates.map(({ id, name }, index) => <div className="result" key={id}>
              <span className="candidate-number">{order(index)}</span>
              <h3>{name}</h3>
              <div className="track" aria-hidden="true"><div style={{ width: (group.valid ? group.counts[id] * 100 / group.valid : 0) + '%' }} /></div>
              <div className="result-amount"><strong>{number.format(group.counts[id])}</strong><span>{formatPercent(group.counts[id], group.valid)}</span></div>
            </div>)}
          </div>
          <footer className="result-footer"><GroupTotals group={group} /><GroupStatus group={group} /></footer>
        </article>)}
      </section>
    </main>
  </div>
}

function Login({ refresh, error, setError }) {
  const [busy, setBusy] = useState(false)
  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const form = new FormData(event.currentTarget)
    try {
      await api('/api/operator/login', Object.fromEntries(form))
      await refresh()
    } catch (failure) {
      setError(failure.status ? failure.message : 'Login gagal karena koneksi bermasalah. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }
  return <section className="panel login-card" aria-labelledby="login-title">
    <h1 id="login-title">Masuk operator</h1>
    <form onSubmit={submit}>
      <label className="field">Username<input name="username" autoComplete="username" required maxLength={80} /></label>
      <label className="field">Password<input name="password" type="password" autoComplete="current-password" required maxLength={128} /></label>
      {error && <p className="feedback" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Sedang masuk…' : 'Masuk'}</button>
    </form>
  </section>
}

const blankCandidate = () => ({ id: crypto.randomUUID(), leader: '', deputy: '' })

function GroupEditor({ group, save, disabled, close }) {
  const [title, setTitle] = useState('')
  const [choices, setChoices] = useState(() => group ? [blankCandidate()] : [blankCandidate(), blankCandidate()])
  function update(id, field, value) {
    setChoices(items => items.map(item => item.id === id ? { ...item, [field]: value } : item))
  }
  function submit(event) {
    event.preventDefault()
    const candidates = choices.map(({ leader, deputy }) => ({ leader: leader.trim(), deputy: deputy.trim() }))
    save(group ? { type: 'candidate', candidate: candidates[0] } : { title: title.trim(), candidates })
  }
  return <form onSubmit={submit} className="editor-form">
    <h2 id="editor-title">{group ? 'Tambah paslon · ' + group.title : 'Tambah ormawa'}</h2>
    <div className="editor-body">
    {!group && <label className="field">Nama ormawa<input value={title} onChange={event => setTitle(event.target.value)} placeholder="Contoh BEM atau HIMA Informatika" maxLength={80} pattern=".*\S.*" required /></label>}
    <div className="edit-choices">
      {choices.map(({ id, leader, deputy }, index) => <fieldset key={id}>
        <legend>Paslon {order(group ? group.candidates.length : index)}</legend>
        <label className="field">Nama calon ketua atau nama opsi<input value={leader} onChange={event => update(id, 'leader', event.target.value)} placeholder="Contoh Nadia atau Kotak Kosong" maxLength={64} pattern=".*\S.*" required /></label>
        <label className="field">Nama calon wakil (opsional)<input value={deputy} onChange={event => update(id, 'deputy', event.target.value)} maxLength={64} /></label>
        {!group && choices.length > 1 && <button type="button" className="subtle" onClick={() => setChoices(items => items.filter(item => item.id !== id))}>Hapus opsi {order(index)}</button>}
      </fieldset>)}
    </div>
    {!group && <button type="button" className="subtle" disabled={choices.length >= 12} onClick={() => setChoices(items => [...items, blankCandidate()])}>+ Tambah paslon</button>}
    </div>
    <div className="dialog-actions"><button type="button" onClick={close}>Batal</button><button className="primary" disabled={disabled}>Simpan</button></div>
  </form>
}

function CountRow({ choice, index, count, disabled, change }) {
  const invalid = choice.id === invalidId
  return <div className={'count-row' + (invalid ? ' invalid-row' : '')}>
    <span className="candidate-number">{invalid ? '–' : order(index)}</span>
    <strong className="candidate-name">{choice.name}</strong>
    <strong className="count">{number.format(count)}</strong>
    <div className="row-actions">
      <button type="button" disabled={disabled || count === 0} aria-label={'Kurangi satu suara ' + choice.name} onClick={() => change(choice.id, -1)}>−1</button>
      <button type="button" disabled={disabled} className="increment" aria-label={'Tambah satu suara ' + choice.name} onClick={() => change(choice.id, 1)}>+1</button>
    </div>
  </div>
}

function OperatorGroup({ group, disabled, send, openEditor, openClose }) {
  const count = (target, delta) => send(group.id, { type: 'count', target, delta })
  const blocked = disabled || Boolean(group.closedAt)
  return <article className="panel tally">
    <div className="group-heading"><h2>{group.title}</h2><GroupStatus group={group} /></div>
    <GroupTotals group={group} />
    {group.candidates.map((choice, index) => <CountRow key={choice.id} choice={choice} index={index} count={group.counts[choice.id]} disabled={blocked} change={count} />)}
    <CountRow choice={{ id: invalidId, name: 'Suara tidak sah' }} count={group.invalid} disabled={blocked} change={count} />
    <div className="panel-actions">
      <button disabled={blocked || group.candidates.length >= 12} onClick={() => openEditor(group)}>+ Tambah paslon</button>
      <button disabled={blocked || !group.undoable} onClick={() => send(group.id, { type: 'undo' })}>Undo terakhir</button>
      <button disabled={!group.total} onClick={() => exportRecap(group, group)}>Unduh CSV</button>
      <button className="primary" disabled={blocked || !group.total} onClick={() => openClose(group)}>Kunci hasil</button>
    </div>
    {group.entries.length > 0 && <details className="activity-log">
      <summary>Aktivitas terakhir</summary>
      <ul>{group.entries.slice().reverse().map(entry => <li key={entry.id}>
        {time.format(new Date(entry.time))} · {entry.reverses ? 'Undo ' : ''}{entry.delta > 0 ? '+1' : '−1'} {group.candidates.find(choice => choice.id === entry.target)?.name ?? 'suara tidak sah'}
      </li>)}</ul>
    </details>}
  </article>
}

const pendingCountKey = 'fks.operator.pending-count.v1'

function restorePendingCount() {
  try {
    const raw = sessionStorage.getItem(pendingCountKey)
    if (raw === null) return null
    const { path, body } = JSON.parse(raw)
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
    const groupId = path.split('/').pop()
    if (path === '/api/operator/groups/' + groupId && uuid.test(groupId) &&
        uuid.test(body.requestId) && body.action.type === 'count' &&
        (body.action.target === invalidId || uuid.test(body.action.target)) &&
        [1, -1].includes(body.action.delta)) return { path, body }
  } catch { /* Keep the tab locked if its pending input cannot be read. */ }
  return { unreadable: true }
}

function Operator({ data, connected, refresh }) {
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [retry, setRetry] = useState(restorePendingCount)
  const [editing, setEditing] = useState(null)
  const [closing, setClosing] = useState(null)
  const editor = useRef(null)
  const closeDialog = useRef(null)
  const saving = useRef(false)
  const username = data?.username
  const locked = pending || !!retry || connected === false
  const closingGroup = data?.groups.find(group => group.id === closing?.id)

  async function perform(operation) {
    if (saving.current) return
    saving.current = true
    setPending(true)
    setError('')
    const isCount = operation.body.action.type === 'count'
    try {
      if (isCount) {
        try {
          sessionStorage.setItem(pendingCountKey, JSON.stringify({ path: operation.path, body: operation.body }))
        } catch {
          setError('Input belum dikirim. Browser perlu bisa menyimpan transaksi di tab ini.')
          return
        }
      }
      await api(operation.path, operation.body)
      if (isCount) sessionStorage.removeItem(pendingCountKey)
      setRetry(null)
      operation.onSuccess?.()
      await refresh()
    } catch (failure) {
      if (!failure.status || failure.status >= 500 || failure.status === 401 || (isCount && [403, 408, 429].includes(failure.status))) {
        setRetry(operation)
        setError(failure.status === 401
          ? 'Sesi berakhir. Masuk lagi, lalu klik Coba kirim ulang.'
          : 'Status penyimpanan belum diketahui. Klik Coba kirim ulang untuk memastikan input hanya dihitung sekali.')
        if (failure.status === 401) await refresh()
      } else {
        if (isCount) {
          try { sessionStorage.removeItem(pendingCountKey) } catch {
            setRetry(operation)
            setError('Transaksi belum bisa dihapus dari penyimpanan tab. Coba lagi.')
            return
          }
        }
        setRetry(null)
        setError(failure.message)
        await refresh()
      }
    } finally {
      saving.current = false
      setPending(false)
    }
  }

  function send(id, action, onSuccess) {
    return perform({
      path: '/api/operator/groups' + (id ? '/' + id : ''),
      body: { requestId: crypto.randomUUID(), action },
      onSuccess,
    })
  }

  async function logout() {
    try {
      await api('/api/operator/logout', {})
      setError('')
      await refresh()
    } catch { setError('Belum bisa keluar. Coba lagi.') }
  }

  function openDialog(ref, update, group) {
    update(group)
    ref.current.showModal()
  }

  return <div className="operator-shell">
    <Topbar operator username={username} logout={logout} />
    <main>
      {connected === false && <p className="feedback" role="status">Koneksi ke server terputus. Mencoba menyambung kembali.</p>}
      {!data && connected !== false && <p role="status">Memuat panel operator…</p>}
      {data && !username && <Login refresh={refresh} error={error} setError={setError} />}
      {username && <>
        <BackupStatus />
        <section className="hero"><div><h1>Panel operator</h1><p className="board-caption">Rekapitulasi suara per ormawa</p></div>
          <button className="primary" disabled={locked} onClick={() => openDialog(editor, setEditing, { group: null })}>+ Tambah ormawa</button>
        </section>
        {retry?.unreadable && <p className="feedback" role="alert">Penyimpanan transaksi tab ini tidak bisa dibaca. Periksa izin penyimpanan browser, lalu muat ulang. Cocokkan rekap sebelum melanjutkan di tab lain.</p>}
        {retry && !retry.unreadable && <div className="feedback" role="status"><p>{error || 'Ada input yang belum terkonfirmasi. Klik Coba kirim ulang untuk memastikan hasilnya.'}</p>
          <button disabled={pending || connected === false} onClick={() => perform(retry)}>Coba kirim ulang</button></div>}
        {error && !retry && <p className="feedback" role="alert">{error}</p>}
        {data.groups.length === 0 && <div className="panel empty">Belum ada ormawa. Tambahkan nama ormawa dan daftar paslonnya untuk mulai.</div>}
        <section className="group-grid" aria-label="Input suara per ormawa">{data.groups.map(group =>
          <OperatorGroup key={group.id} group={group} disabled={locked} send={send}
            openEditor={picked => openDialog(editor, setEditing, { group: picked })}
            openClose={picked => openDialog(closeDialog, setClosing, picked)} />)}
        </section>
        <dialog ref={editor} aria-labelledby="editor-title" onClose={() => setEditing(null)}>
          {editing && <GroupEditor group={editing.group} disabled={locked} close={() => editor.current.close()}
            save={action => send(editing.group?.id, action, () => editor.current?.close())} />}
          {error && <p className="feedback dialog-feedback" role="alert">{error}</p>}
          {retry && <button disabled={pending || connected === false} onClick={() => perform(retry)}>Coba kirim ulang</button>}
        </dialog>
        <dialog ref={closeDialog} aria-labelledby="close-title" onClose={() => setClosing(null)}>
          <h2 id="close-title">Kunci rekap {closingGroup?.title}?</h2>
          <p>Cocokkan total <strong>{number.format(closingGroup?.total ?? 0)}</strong> dengan surat suara fisik. Setelah dikunci, angka dan daftar paslon tidak bisa diubah.</p>
          {error && <p className="feedback" role="alert">{error}</p>}
          <div className="dialog-actions"><button onClick={() => closeDialog.current.close()}>Batal</button>
            {retry ? <button className="primary" disabled={pending || connected === false} onClick={() => perform(retry)}>Coba kirim ulang</button> :
              <button className="primary" disabled={locked || !closingGroup?.total} onClick={() => send(closingGroup.id, { type: 'close' }, () => closeDialog.current?.close())}>Kunci hasil</button>}
          </div>
        </dialog>
      </>}
    </main>
  </div>
}

function App() {
  const operator = location.pathname.replace(/\/$/, '') === '/operator'
  const state = useRecaps(operator)
  return operator ? <Operator {...state} /> : <Audience {...state} />
}

createRoot(document.getElementById('root')).render(<App />)
