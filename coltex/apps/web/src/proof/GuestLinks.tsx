// LaTeX Workspace · Owner controls for a single review edition.
import { useEffect, useRef, useState } from 'react'
import { Link2 } from 'lucide-react'
import { request } from '@/lib/api'
import './guest-links.css'

type Props = { id: string; edition: { id: string; name: string; number: number }; zh: boolean }
type GuestLink = {
  id: string
  label: string
  role: 'viewer' | 'reviewer'
  expiresAt: string
  createdAt: string
  claimedAt: string | null
  revokedAt: string | null
}

const post = <T,>(url: string, body: unknown) => request<T>(url, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  cache: 'no-store', signal: AbortSignal.timeout(20000),
})

export function GuestLinks(props: Props) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className="gl-open" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Link2/>{props.zh ? '邀請訪客' : 'Invite guest'}
    </button>
    {open && <GuestDialog {...props} close={() => setOpen(false)}/>}
  </>
}

function GuestDialog({ id, edition, zh, close }: Props & { close: () => void }) {
  const path = `/api/proof/${id}/${edition.id}/links`
  const dialog = useRef<HTMLDialogElement>(null)
  const name = useRef<HTMLInputElement>(null)
  const address = useRef<HTMLInputElement>(null)
  const [label, setLabel] = useState('')
  const [role, setRole] = useState<GuestLink['role']>('reviewer')
  const [hours, setHours] = useState(168)
  const [links, setLinks] = useState<GuestLink[]>([])
  const [issued, setIssued] = useState<{ link: GuestLink; url: string }>()
  const [copied, setCopied] = useState<boolean>()
  const [confirm, setConfirm] = useState<string>()
  const [busy, setBusy] = useState<'refresh' | 'create' | 'revoke' | undefined>('refresh')
  const [error, setError] = useState('')
  const [now, setNow] = useState(Date.now)
  const viewer = zh ? '僅閱讀' : 'View only'
  const reviewer = zh ? '可審閱' : 'Review'
  const format = new Intl.DateTimeFormat(zh ? 'zh-TW' : 'en', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })

  async function refresh(signal?: AbortSignal) {
    setBusy('refresh')
    setConfirm(undefined)
    try {
      const rows = await request<GuestLink[]>(path, { cache: 'no-store', signal: signal ?? AbortSignal.timeout(20000) })
      if (signal?.aborted) return
      setLinks(rows)
      setNow(Date.now())
      setError('')
    } catch {
      if (!signal?.aborted) setError(zh ? '無法取得連結清單，請重新整理。' : 'Unable to load links. Refresh the list.')
    } finally {
      if (!signal?.aborted) setBusy(undefined)
    }
  }

  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    const controller = new AbortController()
    void refresh(controller.signal)
    const timer = setInterval(() => setNow(Date.now()), 30000)
    return () => {
      controller.abort()
      clearInterval(timer)
      el.close()
    }
  }, [path])

  // Keep the URL only in this dialog, and drop it once it is no longer usable.
  useEffect(() => {
    if (!issued) return
    const row = links.find(item => item.id === issued.link.id)
    if (!row || row.claimedAt || row.revokedAt || Date.parse(row.expiresAt) <= now) setIssued(undefined)
  }, [links, issued, now])

  useEffect(() => {
    if (issued) address.current?.focus()
    else name.current?.focus()
  }, [issued])

  async function create() {
    if (busy || error || issued || !label.trim()) return
    setBusy('create')
    setConfirm(undefined)
    try {
      const { link, token } = await post<{ link: GuestLink; token: string }>(path, {
        label: label.trim(), role, expiresInHours: hours,
      })
      setLinks(rows => [link, ...rows])
      setCopied(undefined)
      setIssued({ link, url: location.origin + '/#/guest/' + token })
      setLabel('')
      setRole('reviewer')
      setHours(168)
    } catch {
      setError(zh ? '無法確認是否已建立。請先重新整理清單，撤銷未收到網址的連結後再試。'
        : 'Creation could not be confirmed. Refresh and revoke any link created without a usable URL before trying again.')
    } finally {
      setBusy(undefined)
    }
  }

  async function revoke(link: GuestLink) {
    if (busy) return
    setBusy('revoke')
    try {
      await post(path + '/' + link.id + '/revoke', {})
      if (link.id === issued?.link.id) setIssued(undefined)
      await refresh()
    } catch {
      setError(zh ? '無法確認撤銷結果，請重新整理清單。' : 'Revocation could not be confirmed. Refresh the list.')
      setBusy(undefined)
    }
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      address.current?.focus()
      address.current?.select()
      setCopied(false)
    }
  }

  const saving = busy === 'create' || busy === 'revoke'
  return <dialog ref={dialog} className="pw-dialog gl-dialog" aria-labelledby="gl-title"
    onCancel={e => { e.preventDefault(); if (!saving) close() }}>
    <header>
      <h2 id="gl-title">{zh ? '邀請訪客' : 'Invite guest'}</h2>
      <button disabled={saving} onClick={close}>{zh ? '關閉' : 'Close'}</button>
    </header>
    <strong>{zh ? '僅限送審版' : 'Only for edition'} {edition.number} · <bdi>{edition.name}</bdi></strong>
    <p>{zh ? '訪客免註冊，不能編輯草稿。連結限領一次，領取後只能用原瀏覽器開啟。請私下傳給本人，勿轉傳。你可以隨時撤銷存取權。'
      : 'Guests need no account and cannot edit drafts. Each link can be claimed once in one browser. Send it privately and ask the guest not to forward it. You can revoke access at any time.'}</p>

    {issued ? <section className="gl-result">
      <strong><bdi>{issued.link.label}</bdi> · {issued.link.role === 'viewer' ? viewer : reviewer}
        {' · '}{zh ? '到期時間' : 'Expires'} {format.format(new Date(issued.link.expiresAt))}</strong>
      <label>{zh ? '邀請連結' : 'Invitation link'}
        <input ref={address} readOnly autoComplete="off" spellCheck={false} dir="ltr" value={issued.url}
          onFocus={e => e.currentTarget.select()}/>
      </label>
      <p>{zh ? '網址只顯示這一次。請先複製，再關閉或建立下一筆。'
        : 'This URL is shown only once. Copy it before closing or creating another link.'}</p>
      <footer>
        <button disabled={!!busy} onClick={() => setIssued(undefined)}>{zh ? '再邀請一人' : 'Invite another'}</button>
        <button className="pw-primary" disabled={!!busy || !!error} onClick={() => void copy(issued.url)}>
          {zh ? '複製連結' : 'Copy link'}
        </button>
      </footer>
      {copied !== undefined && <div role="status">{copied
        ? (zh ? '已複製連結。' : 'Link copied.')
        : (zh ? '無法自動複製，請手動複製上方網址。' : 'Copy failed. Copy the URL above manually.')}</div>}
    </section> : <form autoComplete="off" onSubmit={e => { e.preventDefault(); void create() }}>
      <label>{zh ? '訪客顯示名稱' : 'Guest display name'}
        <input ref={name} required maxLength={60} value={label} disabled={saving} onChange={e => setLabel(e.target.value)}
          placeholder={zh ? '例如：林教授' : 'e.g. Dr. Lin'}/>
      </label>
      <div className="gl-options">
        <label>{zh ? '權限' : 'Permission'}
          <select value={role} disabled={saving} onChange={e => setRole(e.target.value as GuestLink['role'])}>
            <option value="viewer">{viewer}</option>
            <option value="reviewer">{reviewer}</option>
          </select>
        </label>
        <label>{zh ? '有效期限' : 'Expires in'}
          <select value={hours} disabled={saving} onChange={e => setHours(Number(e.target.value))}>
            <option value={1}>{zh ? '1 小時' : '1 hour'}</option>
            <option value={24}>{zh ? '24 小時' : '24 hours'}</option>
            <option value={168}>{zh ? '7 天' : '7 days'}</option>
            <option value={720}>{zh ? '30 天' : '30 days'}</option>
          </select>
        </label>
      </div>
      <p aria-live="polite">{role === 'viewer'
        ? (zh ? '僅能閱讀和下載 PDF。' : 'Can only read and download the PDF.')
        : (zh ? '可閱讀文章、下載 PDF、查看同版討論與姓名，並以此名稱留言及提出修訂。'
          : 'Can read the article, download the PDF, see shared discussions and names in this edition, and comment and suggest edits under this name.')}</p>
      <footer>
        <button className="pw-primary" disabled={!!busy || !!error || !label.trim()}>
          {busy === 'create' ? (zh ? '建立中…' : 'Creating…') : (zh ? '建立連結' : 'Create link')}
        </button>
      </footer>
    </form>}

    <header className="gl-list">
      <h3>{zh ? '本版連結' : 'Edition links'}</h3>
      <button disabled={!!busy} onClick={() => void refresh()}>{busy === 'refresh'
        ? (zh ? '載入中…' : 'Loading…') : (zh ? '重新整理' : 'Refresh')}</button>
    </header>
    {error && <div role="alert" className="pw-alert">{error}</div>}
    {!error && !busy && !links.length && <p>{zh ? '尚無訪客連結。' : 'No guest links yet.'}</p>}
    <ul>{links.map(link => {
      const expired = Date.parse(link.expiresAt) <= now
      const state = link.revokedAt ? (zh ? '已撤銷' : 'Revoked') : expired ? (zh ? '已到期' : 'Expired')
        : link.claimedAt ? (zh ? '已領取' : 'Claimed') : (zh ? '未領取' : 'Unclaimed')
      return <li key={link.id}>
        <div>
          <strong><bdi>{link.label}</bdi></strong> · {link.role === 'viewer' ? viewer : reviewer} · {state}
          <p>{zh ? '到期時間' : 'Expires'} {format.format(new Date(link.expiresAt))}</p>
        </div>
        {!expired && !link.revokedAt && <footer>
          <button className="gl-revoke" disabled={!!busy || !!error}
            onClick={() => confirm === link.id ? void revoke(link) : setConfirm(link.id)}>
            {confirm === link.id ? (zh ? '確認撤銷' : 'Confirm revocation') : (zh ? '撤銷' : 'Revoke')}
          </button>
          {confirm === link.id && <button disabled={!!busy} onClick={() => setConfirm(undefined)}>{zh ? '取消' : 'Cancel'}</button>}
        </footer>}
      </li>
    })}</ul>
  </dialog>
}
