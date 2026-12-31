// LaTeX Workspace · Review a single authorization request in the signed-in browser.
import { useEffect, useRef, useState } from 'react'
import { Logo, SourceLink } from '@/components/brand'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { ApiError, request } from '@/lib/api'
import type { SessionUser } from '@/lib/auth'
import { getLocale } from '@/lib/i18n'
import {
  durations, modeLabels, modes, validCallback, validGrant, validReturn,
  type AgentMode, type Draft, type Duration,
} from '@/lib/agent-access'

type ConsentRequest = { clientName: string; redirectUri: string; projects: Draft[] }

function Permissions({ info, url }: { info: ConsentRequest; url: string }) {
  const zh = getLocale() === 'zh-TW'
  const [selected, setSelected] = useState<string[]>([])
  const [mode, setMode] = useState<AgentMode>()
  const [days, setDays] = useState<Duration>()
  const [templates, setTemplates] = useState(false)
  const [decision, setDecision] = useState<'allow' | 'deny'>()
  const sending = decision !== undefined
  const [declined, setDeclined] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const submitted = useRef(false)
  const editorSelected = info.projects.some(p => p.role === 'editor' && selected.includes(p.id))
  const ready = validGrant(info.projects, selected, mode, days, templates)
  const labels = modeLabels(zh)
  const descriptions = zh ? {
    read: '讀取檔案和討論、編譯 PDF，不改動原稿。',
    suggest: '可讀取及編譯，另可提出修改建議，交由人員審核。',
    fork: '可讀取及編譯，只能編輯這條連線新建的副本。限擁有者。',
    edit: '可讀取、編譯並改動勾選的原稿，不需逐次審核。只有擁有者能建立版本。',
  } : {
    read: 'Read files and discussions and compile PDFs without changing drafts.',
    suggest: 'Read, compile and propose changes for human review.',
    fork: 'Read, compile and edit only copies created by this connection. Owners only.',
    edit: 'Read, compile and change selected originals without further review. Only owners can create versions.',
  }

  async function decide(allow: boolean) {
    if (submitted.current || (allow && !ready)) return
    submitted.current = true
    setDecision(allow ? 'allow' : 'deny')
    const hash = window.location.hash
    try {
      const result = await request<{ redirectUri: string }>(url, {
        method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(allow ? { allow, projects: selected, mode, days, templates } : { allow }),
      })
      if (!validReturn(result.redirectUri, info.redirectUri, allow, window.location.origin)) {
        setUncertain(true)
        return
      }
      if (window.location.hash === hash) window.location.replace(result.redirectUri)
    } catch (error) {
      if (error instanceof ApiError && [400, 401, 403, 410].includes(error.status)) {
        setDeclined(true)
        return
      }
      // Do not replay the decision. Its result might already have reached the server.
      setUncertain(true)
    }
  }

  if (declined) return <p role="alert">{zh ? '這次請求未通過。請核對登入狀態與草稿權限，回到工具重新連線。' :
    'Request declined. Check your sign-in and draft access, then restart from your tool.'}</p>

  if (uncertain) return (
    <div role="alert" className="space-y-3">
      <p>{zh ? '無法確認授權結果，已停止跳轉。請先核對連線清單，撤銷不需要的權限。' :
        'Could not confirm authorization. The redirect was stopped. Check your connections and revoke any unwanted access.'}</p>
      <a className="inline-flex min-h-11 items-center underline underline-offset-4" href="#/settings/connect-ai">
        {zh ? '查看我的連線' : 'Review my connections'}
      </a>
    </div>
  )

  return (
    <div className="space-y-5 accent-[var(--primary)]">
      <div className="space-y-2">
        <dl className="grid gap-x-3 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt className="text-muted-foreground">{zh ? '應用程式名稱（未經驗證）' : 'App name (unverified)'}</dt>
          <dd className="font-medium [overflow-wrap:anywhere]"><bdi>{info.clientName}</bdi></dd>
          <dt className="text-muted-foreground">{zh ? '本機回傳位址' : 'Local callback'}</dt>
          <dd><code dir="ltr" className="text-xs [overflow-wrap:anywhere]">{info.redirectUri}</code></dd>
        </dl>
        <p><strong>{zh ? '只允許你剛剛親自發起的請求。' : 'Only allow requests you just started yourself.'}</strong>{' '}
          {zh ? '應用程式可自訂名稱。請核對回傳位址，有疑慮就拒絕。' :
            'Apps choose their own names. Check the callback and deny if unsure.'}</p>
        <p className="text-muted-foreground">{zh ?
          '即使唯讀，AI 工具也可能把檔案、歷史版本、討論及編譯結果傳給外部供應商。撤銷連線無法收回已傳出的資料。' :
          'Even with read-only access, your tool may share files, history, discussions and build results with an external provider. Revoking access cannot recall that data.'}</p>
      </div>

      <fieldset disabled={sending} className="min-w-0">
        <legend className="mb-2 font-semibold">{zh ? '可存取的草稿' : 'Draft access'}</legend>
        {info.projects.length >= 50 && <p className="mb-1 text-xs tabular-nums" aria-live="polite">
          {zh ? '已選草稿 ' : 'Selected drafts '}{selected.length} / 50</p>}
        {info.projects.length ? (
          <div className="max-h-48 divide-y overflow-y-auto rounded-lg border">
            {info.projects.map(p => {
              const blocked = (mode === 'fork' && p.role === 'editor') || (selected.length >= 50 && !selected.includes(p.id))
              return (
                <label key={p.id} className="flex min-h-11 items-center gap-3 px-3 py-2 hover:bg-muted has-checked:bg-muted has-disabled:text-muted-foreground">
                  <input type="checkbox" className="size-4 shrink-0" value={p.id} disabled={blocked} checked={selected.includes(p.id)}
                    onChange={e => setSelected(e.target.checked ? [...selected, p.id] : selected.filter(id => id !== p.id))} />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]"><bdi>{p.name}</bdi> · <bdi>{p.label}</bdi>
                    <code className="block text-xs text-muted-foreground" dir="ltr">{p.id}</code></span>
                  <span className="shrink-0 text-xs text-muted-foreground">{p.role === 'owner' ?
                    (zh ? '擁有者' : 'Owner') : (zh ? '編輯者' : 'Editor')}</span>
                </label>
              )
            })}
          </div>
        ) : <p className="text-muted-foreground">{zh ?
          '目前沒有可授權的草稿。選擇「只改新副本」後，仍可單獨授權從範本或 ZIP 建立專案。' :
          'No eligible drafts. Choose “Edit new copies only” to allow creating projects from templates or ZIP files.'}</p>}
      </fieldset>

      <fieldset disabled={sending}>
        <legend className="mb-2 font-semibold">{zh ? '操作權限' : 'Permissions'}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {modes.map(value => (
            <label key={value} className="flex items-start gap-3 rounded-lg border p-3 hover:bg-muted/50 has-checked:border-ring has-checked:bg-muted has-disabled:text-muted-foreground">
              <input className="mt-0.5 size-4 shrink-0" type="radio" name="mode" value={value} checked={mode === value}
                disabled={value === 'fork' && editorSelected}
                onChange={() => { setMode(value); setTemplates(false) }} />
              <span>
                <span className="block font-medium">{labels[value]}</span>
                <span className="block text-xs text-muted-foreground">{descriptions[value]}</span>
              </span>
            </label>
          ))}
        </div>
        {(mode === 'fork' || mode === 'edit') &&
          <label className="mt-2 flex min-h-11 items-center gap-3">
            <input type="checkbox" className="size-4 shrink-0" checked={templates} onChange={e => setTemplates(e.target.checked)} />
            {zh ? '另允許從內建範本或 ZIP 建立新專案，也可用已勾選的自有範本專案轉換新稿' :
              'Also allow creating editable projects or converting my own drafts into new versions using built-in templates, ZIP files or my selected template drafts'}
          </label>}
      </fieldset>

      <fieldset disabled={sending}>
        <legend className="mb-1 font-semibold">{zh ? '有效期限' : 'Duration'}</legend>
        <div className="flex gap-4">
          {durations.map(value => (
            <label key={value} className="flex min-h-11 items-center gap-2">
              <input type="radio" name="days" className="size-4" value={value} checked={days === value} onChange={() => setDays(value)} />
              {value}{zh ? ' 天' : value === 1 ? ' day' : ' days'}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center justify-end gap-3 border-t pt-4">
        <p className="mr-auto text-xs text-muted-foreground" aria-live="polite">
          {ready ? (zh ? '已選 ' + selected.length + ' 份草稿' : 'Selected drafts: ' + selected.length) +
            (templates ? (zh ? ' · 可建立專案' : ' · Can create projects') : '') :
            (zh ? '請選擇草稿或建立專案、權限與期限。' : 'Choose drafts or project creation, permissions and duration.')}
        </p>
        <Button className="h-11 px-4" variant="outline" disabled={sending} onClick={() => void decide(false)}>
          {decision === 'deny' && <Spinner />}{zh ? '拒絕' : 'Deny'}
        </Button>
        <Button className="h-11 px-4" disabled={!ready || sending} onClick={() => void decide(true)}>
          {decision === 'allow' && <Spinner />}{zh ? '允許連線' : 'Allow connection'}
        </Button>
      </div>
    </div>
  )
}

export default function AgentConsentPage({ requestId, user }: { requestId: string; user: SessionUser }) {
  const zh = getLocale() === 'zh-TW'
  const [info, setInfo] = useState<ConsentRequest>()
  const [failed, setFailed] = useState(false)
  const url = '/api/agent/requests/' + encodeURIComponent(requestId)
  useEffect(() => {
    let live = true
    request<ConsentRequest>(url, { cache: 'no-store', redirect: 'error' }).then(data => {
      if (!live) return
      if (!validCallback(data.redirectUri)) setFailed(true)
      else setInfo(data)
    }, () => { if (live) setFailed(true) })
    return () => { live = false }
  }, [url])

  return (
    <div className="lw-shell min-h-full px-4 py-4 text-sm sm:py-6">
      <div className="mx-auto max-w-3xl">
        <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <Logo /><bdi className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">{user.username ? '@' + user.username : user.name}</bdi>
        </header>
        <main className="rounded-xl border bg-card p-4 [--primary:#106556] [--primary-foreground:white] sm:p-6">
          <h1 className="mb-4 text-xl font-semibold">{zh ? '授權 AI 連線' : 'Authorize an AI connection'}</h1>
          {failed ? <div role="alert">
            <p>{zh ? '無法驗證請求，可能已過期或使用過。請從你的 AI 工具重新發起。' :
              'Could not verify the request. It may have expired or already been used. Start again from your AI tool.'}</p>
            <a href="#/settings/connect-ai" className="inline-flex min-h-11 items-center underline underline-offset-4">
              {zh ? '查看連線設定' : 'View connection settings'}
            </a>
          </div> : info ? <Permissions info={info} url={url} /> :
            <p role="status">{zh ? '正在核對請求…' : 'Checking the request…'}</p>}
        </main>
        <footer className="mt-2"><SourceLink /></footer>
      </div>
    </div>
  )
}
