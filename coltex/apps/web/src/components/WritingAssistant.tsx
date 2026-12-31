// LaTeX Workspace · 2026-12-31 · Explicit, single-turn GPT writing for authorized owners and editors.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { diffWordsWithSpace } from 'diff'
import { ArrowLeft, Copy, ExternalLink, Monitor, PenLine, Send } from 'lucide-react'
import { toast } from 'sonner'
import { agentTask, taskNames } from '../lib/agent-handoff.ts'
import { ApiError, request } from '../lib/api.ts'
import { copyText } from '../lib/clipboard.ts'
import { getLocale, intlLocale } from '../lib/i18n.ts'
import type { CodeEditorHandle } from './CodeEditor.tsx'
import { Button } from './ui/button.tsx'
import { Checkbox } from './ui/checkbox.tsx'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.tsx'
import { Spinner } from './ui/spinner.tsx'
import { Switch } from './ui/switch.tsx'
import { Textarea } from './ui/textarea.tsx'
import { canReplace, capture, excerptLimit, instructionLimit, matches, wholeDocument } from './writing-selection.ts'
import { grantActive, maySend, outcomeUnknown, type WritingAccess as Access } from './writing-access.ts'

type Props = {
  projectId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  editor: CodeEditorHandle | null
  docId?: string
  latex: boolean
  onDesktop?: () => void
  synced: boolean
}

const templates = [
  ['潤飾', 'Polish', '潤飾語句，保留語言、原意與所有數值。只回傳修訂後的文字。', 'Polish the prose in its original language. Keep the meaning and all figures. Return only the revision.'],
  ['翻譯', 'Translate', '將英文翻為繁體中文，中文翻為英文。保留 LaTeX 指令。只回傳譯文。', 'Translate English to Traditional Chinese or Chinese to English. Preserve LaTeX commands. Return only the translation.'],
  ['改寫', 'Rewrite', '用更簡潔的語句改寫，保留原意和引用。只回傳改寫後的文字。', 'Rewrite concisely, preserving meaning and citations. Return only the revision.'],
  ['草稿', 'Draft', '依照下方要點撰寫草稿。標示待補資訊，勿虛構數據或文獻。', 'Draft a passage from these notes. Flag gaps without inventing data or sources.'],
  ['公式', 'Equation', '將下方描述寫成 LaTeX 公式，並說明變數。', 'Express the description as a LaTeX equation and define its variables.'],
  ['表格', 'Table', '以所附資料製作 LaTeX 表格，保留單位與精度。', 'Build a LaTeX table from these data, preserving units and precision.'],
  ['編譯錯誤', 'Compile error', '解釋這段編譯錯誤，指出可能原因與最小修正。', 'Explain this compilation error, its likely cause and the smallest fix.'],
  ['引用檢查', 'Check citations', '只比對片段中的引用鍵與所附文獻條目，標出不一致與無法驗證之處。', 'Compare citation keys only against the supplied entries. Flag mismatches and unverifiable references.'],
] as const

function json(method: 'POST' | 'PUT', body: unknown): RequestInit {
  return { method, redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
}

function Changes({ before, after }: { before: string; after: string }) {
  // Bound the diff cost for a translation or a long, unrelated answer.
  const edits = useMemo(() => diffWordsWithSpace(before, after, { maxEditLength: 500 }), [before, after])
  const parts = edits ?? [{ value: before, removed: true, added: false }, { value: after, added: true, removed: false }]
  return parts.map((p, i) => p.removed ?
    <del key={i} className="bg-red-50 text-red-900 dark:bg-red-500/15 dark:text-red-200">{p.value}</del> : p.added ?
    <ins key={i} className="bg-emerald-50 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-200">{p.value}</ins> :
    <span key={i}>{p.value}</span>)
}

export function WritingAssistant(props: Props) {
  // Keep an in-flight request alive when the dialog is hidden. Never repeat a submission on reopen.
  const [keep, setKeep] = useState(false)
  return props.open || keep ? <Composer {...props} retain={setKeep} /> : null
}

function AgentTask({ projectId, copy }: {projectId: string; copy: (text: string) => Promise<void>}) {
  const zh = getLocale() === 'zh-TW'
  const [index, setIndex] = useState(0)
  const task = agentTask(projectId, index, zh)
  return (
    <details className="min-w-0 rounded-lg border bg-muted/40 px-3 text-sm">
      <summary className="cursor-pointer py-3 font-medium">{zh ? '交給 Codex 或 Claude Code' : 'Use Codex or Claude Code'}</summary>
      <div className="grid min-w-0 grid-cols-1 gap-3 pb-3">
        <select className="h-10 w-full min-w-0 rounded-lg border bg-popover px-2 max-sm:h-11" value={index}
          aria-label={zh ? '選擇任務' : 'Choose a task'} onChange={e => setIndex(Number(e.target.value))}>
          {taskNames(zh).map((name, i) => <option value={i} key={name}>{name}</option>)}
        </select>
        {task ? <>
          <div className="grid min-w-0 gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-muted-foreground">{zh ? '任務預覽' : 'Task preview'}</span>
              <Button type="button" variant="ghost" className="max-sm:h-11" onClick={() => void copy(task.prompt)}>
                <Copy />{zh ? '複製任務' : 'Copy task'}
              </Button>
            </div>
            <p className="select-text leading-relaxed [overflow-wrap:anywhere]">{task.prompt}</p>
          </div>
          <p className="border-t pt-3 text-sm text-muted-foreground">
            {zh ? '只在這台電腦預填上方文字，請到工具內確認再送出。若未開啟，請複製任務後貼上。' :
              'Review the prefilled text on this computer and send it in the app. If nothing opens, copy and paste the task.'}
          </p>
          <div className="grid gap-2 min-[390px]:grid-cols-2">
            <Button asChild variant="outline" className="h-10 max-sm:h-11">
              <a href={task.codex} rel="noreferrer" aria-label={zh ? '開啟 Codex' : 'Open Codex'}>
                {'Codex'}<ExternalLink aria-hidden="true" />
              </a>
            </Button>
            <Button asChild variant="outline" className="h-10 max-sm:h-11">
              <a href={task.claude} rel="noreferrer" aria-label={zh ? '開啟 Claude Code' : 'Open Claude Code'}>
                {'Claude Code'}<ExternalLink aria-hidden="true" />
              </a>
            </Button>
          </div>
        </> : <p role="alert">{zh ? '無法辨識草稿，請重新開啟專案。' : 'Draft unavailable. Reopen the project.'}</p>}
      </div>
    </details>
  )
}

function Composer({ onDesktop, projectId, editor, docId, synced, latex, open, onOpenChange, retain }: Props & {
  retain: (keep: boolean) => void
}) {
  const zh = getLocale() === 'zh-TW'
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/writing'
  const [access, setAccess] = useState<Access>()
  const [loadFailed, setLoadFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const [consent, setConsent] = useState(false)
  const [instruction, setInstruction] = useState('')
  const [result, setResult] = useState('')
  const [diff, setDiff] = useState(false)
  const prompt = useRef<HTMLTextAreaElement>(null)
  useSyncExternalStore(
    useCallback(cb => editor?.subscribe(cb) ?? (() => {}), [editor]),
    () => editor?.getView()?.state,
  )
  const view = editor?.getView() ?? null
  const [source, setSource] = useState(() => capture(view, docId))
  const [text, setText] = useState(source?.text ?? '')
  const selected = !!source && source.text === text
  const stale = source && !matches(source, view, docId)
  const whole = wholeDocument(view, instruction, text)
  const oversize = instruction.length > instructionLimit || text.length > excerptLimit
  const money = (cents: number) => (cents / 100).toLocaleString(intlLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const active = !!access && grantActive(access, Date.now())
  const blocked = !access ? '' :
    !active ? (zh ? '贈額暫不可用，已暫停送出。仍可整理及複製指令。' :
      'Sending is paused until grant credit is available. You can still prepare and copy a prompt.') :
    !access.projectEnabled ? (access.owner ?
      (zh ? '開啟後，有 AI 權限的擁有者與編輯者各自使用個人額度。' : 'Enable for authorized owners and editors. Each uses their own allowance.') :
      (zh ? '請專案擁有者開啟雲端寫作。' : 'Ask the owner to enable cloud writing.')) :
    !access.allowed ? (zh ? '請站主開通內建 GPT。' : 'Ask the site owner for built-in GPT access.') :
    !maySend(access, Date.now()) ? (zh ? '目前可用額度不足，已暫停送出。' : 'Insufficient allowance to send a request.') : ''
  const canConsent = open && !!access && !blocked && !saving && !busy && !uncertain &&
    !whole && !oversize && !stale && !result
  const ready = canConsent && consent && !!instruction.trim()
  const applyAllowed = () => !!(source && selected && synced && latex && canReplace(source, editor?.getView() ?? null, docId, result))
  const replaceable = !!result && applyAllowed()

  useEffect(() => {
    if (!open || saving || busy) return
    let live = true
    setLoadFailed(false)
    setConsent(false)
    setAccess(undefined)
    request<Access>(url, { cache: 'no-store' }).then(value => {
      if (live) setAccess(value)
    }, () => {
      if (live) {
        setAccess(undefined)
        setLoadFailed(true)
      }
    })
    return () => { live = false }
  }, [url, open, reload, saving, busy])

  useEffect(() => {
    if (!open || !access?.available || !access.expiresAt) return
    const expires = Date.parse(access.expiresAt)
    if (!Number.isFinite(expires)) return
    // Recheck on wake and avoid the browser's 32-bit timeout overflow.
    let timer: number
    const check = () => {
      const left = expires - Date.now()
      if (left > 0) timer = window.setTimeout(check, Math.min(left, 2_000_000_000))
      else {
        setConsent(false)
        setAccess(current => current === access ? { ...access, available: false } : current)
      }
    }
    check()
    return () => window.clearTimeout(timer)
  }, [access, open])

  async function toggle(enabled: boolean) {
    if (!open || !access?.owner || saving || busy || (enabled && !grantActive(access, Date.now()))) return
    setConsent(false)
    setSaving(true)
    try {
      setAccess(await request<Access>(url, json('PUT', { enabled })))
    } catch {
      setAccess(undefined)
      toast.error(zh ? '無法確認專案設定，請重新核對。' : 'Could not confirm the project setting. Check it again.')
    } finally {
      setSaving(false)
    }
  }

  async function submit() {
    if (!ready || pending.current || !access || !maySend(access, Date.now())) return
    pending.current = true
    retain(true)
    setBusy(true)
    setConsent(false)
    setError('')
    setAccess(undefined)
    try {
      const response = await request<{ text: string }>(url, {
        ...json('POST', { instruction, text, requestId: crypto.randomUUID(), consent: true }),
        signal: AbortSignal.timeout(120_000),
      })
      if (!response.text?.trim()) throw new Error('No suggestion')
      setResult(response.text)
      setDiff(!!text.trim() && response.text !== text)
    } catch (e) {
      const status = e instanceof ApiError ? e.status : undefined
      if (outcomeUnknown(status)) {
        setUncertain(true)
        setError(zh ? '結果尚未確認。這次請求可能已使用額度，請由站主核對，勿重送。' :
          'Result unknown. This request may have used credit. Ask the site owner to check before sending again.')
      } else {
        setError(status === 429 ? (zh ? '目前無法預留額度，請核對可用金額。' : 'Could not reserve credit. Check the available amount.') :
          status === 403 ? (zh ? '未取得送出權限，請核對帳號與專案設定。' : 'Access denied. Check your account and project settings.') :
            (zh ? '請求未通過，請核對寫作指令與片段。' : 'Request declined. Check your instructions and excerpt.'))
      }
    } finally {
      setBusy(false)
      pending.current = false
    }
  }

  function apply() {
    const current = editor?.getView()
    if (!current || !source || !applyAllowed()) {
      toast.error(zh ? '無法確認原文，請複製建議後手動比對。' : 'The selection could not be verified. Copy and compare manually.')
      return
    }
    const { from, to } = source.selection.main
    current.dispatch({ changes: { from, to, insert: result }, userEvent: 'input.replace' })
    retain(false)
    onOpenChange(false)
    current.focus()
  }

  async function copy(value: string) {
    const notice = { id: 'writing-copy' }
    if (await copyText(value).catch(() => false)) toast.success(zh ? '已複製' : 'Copied', notice)
    else toast.error(zh ? '無法複製，請選取文字後手動複製。' : 'Select and copy the text manually.', notice)
  }

  function edit(next: string) {
    setInstruction(next)
    setConsent(false)
  }

  function resetInput(discard = false) {
    const next = discard ? undefined : capture(view, docId)
    if (discard) setInstruction('')
    setUncertain(false)
    setSource(next)
    setText(next?.text ?? '')
    setConsent(false)
    setResult('')
    setError('')
    retain(false)
  }

  const projectLabel = zh ? '此專案的雲端寫作' : 'Cloud writing for this project'
  return (
    <Dialog open={open} onOpenChange={next => {
      if (!next) {
        setConsent(false)
        setAccess(undefined)
        if (!busy && !error) retain(false)
      }
      onOpenChange(next)
    }}>
      <DialogContent className="max-h-[92dvh] grid-cols-1 overflow-y-auto sm:max-w-xl sm:p-6"
        onOpenAutoFocus={event => {
          if (!prompt.current || busy || uncertain) return
          event.preventDefault()
          if (window.matchMedia('(pointer: coarse)').matches) {
            if (event.target instanceof HTMLElement) event.target.querySelector<HTMLElement>('[data-slot=dialog-title]')?.focus()
          } else prompt.current.focus({ preventScroll: true })
        }}>
        <div className="flex flex-wrap items-center justify-between gap-2 pr-7">
          <DialogTitle tabIndex={-1} className="flex items-center gap-2 text-lg outline-none">
            <PenLine className="size-5" />{zh ? 'AI 寫作' : 'AI writing'}
          </DialogTitle>
          <a href="#/settings/connect-ai" target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-8 w-fit flex-wrap items-center gap-1.5 text-sm underline underline-offset-4 max-sm:min-h-11">
            {zh ? '連接我的 AI' : 'Connect my AI'}
            <ExternalLink className="size-4" aria-hidden="true" />
            <span className="sr-only">{zh ? '另開分頁' : 'Opens a new tab'}</span>
          </a>
        </div>
        {onDesktop && !busy && !result && (
          <Button type="button" className="min-h-11 w-full bg-emerald-800 text-white hover:bg-emerald-900 dark:bg-emerald-300 dark:text-emerald-950 dark:hover:bg-emerald-200" onClick={() => { onOpenChange(false); onDesktop() }}>
            <Monitor aria-hidden="true" />{zh ? '交給我的電腦' : 'Send to my computer'}
          </Button>
        )}
        {!busy && !result && <AgentTask projectId={projectId} copy={copy} />}
        <div className="grid min-w-0 gap-1 border-t pt-3">
          <h3 className="font-medium">{zh ? '內建 GPT 寫作助手' : 'Built-in GPT writing assistant'}</h3>
          <DialogDescription className="text-sm tabular-nums" aria-live="polite">
            {busy ? (zh ? '正在產生建議，可先關閉視窗，稍後回來查看。' : 'Generating. You can close this dialog and return later.') :
              loadFailed ? (zh ? '無法讀取權限與額度。' : 'Access and allowance unavailable.') :
              !access ? (zh ? '正在核對使用權限…' : 'Checking access…') :
              !access.allowed ? (zh ? '此帳號尚未開通內建 GPT。仍可連接自己的 AI。' : 'Built-in GPT is disabled. You can still connect your own AI.') :
              (zh ? '個人累計上限 ' : 'Personal cap ') + 'US$' + money(access.budgetCents) +
                (zh ? '（不自動重置）' : ' · No automatic reset')}
          </DialogDescription>
        </div>
        {access?.allowed && (
          <div className="grid min-w-0 gap-1.5 text-sm tabular-nums">
            <dl className="grid gap-1 min-[24rem]:grid-cols-3">
              {[[zh ? '目前可用' : 'Available', active ? access.remainingCents : 0],
                [zh ? '個人已用' : 'Used', access.usedCents],
                [zh ? '個人預留' : 'On hold', access.heldCents]].map(([label, cents]) => (
                <div key={label} className="flex justify-between min-[24rem]:block">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-medium">{typeof cents === 'number' ? 'US$' + money(cents) : '—'}</dd>
                </div>
              ))}
            </dl>
            {active && access.expiresAt && <p className="text-muted-foreground [overflow-wrap:anywhere]">
              {access.model} · {zh ? '試用至 ' : 'Trial ends '}
              <time dateTime={access.expiresAt}>{new Date(access.expiresAt).toLocaleString(intlLocale(), {
                year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
              })}</time>
            </p>}
            {access.heldCents > 0 && <p className="text-muted-foreground">{zh ?
              '可用金額已扣除預留額度，待請求結果確認後結算。' :
              'Available credit excludes holds for requests awaiting confirmation.'}</p>}
          </div>
        )}
        {(loadFailed || uncertain) && <Button className="justify-self-start max-sm:h-11" variant="outline" onClick={() => setReload(n => n + 1)}>
          {zh ? '重新讀取權限與額度' : 'Refresh access and allowance'}
        </Button>}
        {access && (access.owner || blocked) && (
          <div className="flex items-center justify-between gap-4 rounded-lg bg-muted/60 px-3 py-2.5">
            <div className="grid gap-1">
              {access.owner && <span className="font-medium">{projectLabel}</span>}
              {access.owner && access.projectEnabled && !blocked && <p className="text-sm text-muted-foreground">
                {zh ? '擁有者與編輯者各自使用個人額度。' : 'Owners and editors use their own allowances.'}
              </p>}
              {blocked && <p className="text-sm text-muted-foreground">{blocked}</p>}
            </div>
            {access.owner && <Switch checked={access.projectEnabled} disabled={(!access.projectEnabled && !active) || saving || busy} onCheckedChange={toggle}
              aria-label={projectLabel} />}
          </div>
        )}
        {result ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 role="status" className="font-medium">{zh ? '寫作建議' : 'Suggestion'}</h3>
              {!!text.trim() && result !== text && (
                <label className="flex min-h-8 items-center gap-2 max-sm:min-h-11">
                  <Checkbox checked={diff} onCheckedChange={v => setDiff(v === true)} />
                  {zh ? '顯示原文差異' : 'Show changes'}
                </label>
              )}
            </div>
            <div className="max-h-[40dvh] overflow-auto rounded-lg border p-3 leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]">
              {diff ? <Changes before={text} after={result} /> : result}
            </div>
            <p className="text-sm text-muted-foreground">
              {stale ? (zh ? '檔案或選取範圍已變更，請複製後手動比對。' : 'File or selection changed. Copy and compare manually.') :
                replaceable ? (zh ? '請核對內容與引用。套用只會取代原本選取的文字。' : 'Check claims and citations. Applying replaces only the original selection.') :
                  (zh ? '僅可直接替換已同步的單行純文字。請先核對建議，再複製使用。' : 'Only synced, single-line prose can be replaced. Review before copying.')}
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button className="mr-auto max-sm:h-11" variant="ghost" onClick={() => setResult('')}>
                <ArrowLeft />{zh ? '修改指令' : 'Edit prompt'}
              </Button>
              <Button className="max-sm:h-11" variant={replaceable ? 'outline' : 'default'} onClick={() => void copy(result)}>
                <Copy />{zh ? '複製建議' : 'Copy suggestion'}
              </Button>
              {replaceable && <Button className="max-sm:h-11" onClick={apply}>{zh ? '套用至選取文字' : 'Replace selection'}</Button>}
            </div>
          </>
        ) : (
          <>
            <div className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="writing-prompt" className="font-medium">{zh ? '寫作指令' : 'Instructions'}</label>
                <select value="" disabled={busy || uncertain} className="h-9 rounded-lg border border-input bg-popover px-2 max-sm:h-11"
                  aria-label={zh ? '插入指令範本' : 'Insert a prompt'} onChange={e => {
                    const template = templates[Number(e.target.value)]
                    edit(template[zh ? 2 : 3] + (instruction ? '\n' + instruction : ''))
                    prompt.current?.focus()
                  }}>
                  <option value="" disabled>{zh ? '插入指令範本' : 'Insert a prompt'}</option>
                  {templates.map((v, i) => <option key={i} value={i}>{v[zh ? 0 : 1]}</option>)}
                </select>
              </div>
              <Textarea ref={prompt} id="writing-prompt" className="min-h-24 max-h-52" value={instruction}
                readOnly={busy || uncertain} onChange={e => edit(e.target.value)} spellCheck={false}
                placeholder={zh ? '描述想要的結果，或貼上 Claude Code 整理的完整指令。' :
                  'Describe your goal or paste a complete prompt prepared in Claude Code.'} />
              <span className="text-right text-xs text-muted-foreground tabular-nums">{instruction.length} / 4,000</span>
            </div>
            <div className="grid gap-2">
              <label htmlFor="writing-source" className="flex justify-between gap-2 font-medium">
                {selected ? (zh ? '已選取的原文' : 'Selected source') : (zh ? '參考片段（選填）' : 'Excerpt (optional)')}
                <span className="text-xs font-normal text-muted-foreground tabular-nums">{text.length} / 12,000</span>
              </label>
              <Textarea id="writing-source" className="min-h-24 max-h-52" value={text}
                readOnly={busy || uncertain} onChange={e => { setText(e.target.value); setConsent(false) }} spellCheck={false}
                placeholder={zh ? '貼上短文或錯誤訊息，也可以先在編輯區選取一段文字。' :
                  'Paste a short passage or error, or select an excerpt before opening.'} />
              {stale && !busy && !uncertain && <Button className="h-auto min-h-11 whitespace-normal" variant="outline" onClick={() => resetInput()}>
                {zh ? '選取已變更，改用最新選取範圍' : 'Selection changed. Use current selection'}
              </Button>}
            </div>
            {!source && view && !view.state.selection.main.empty && !text && (
              <p className="text-sm text-muted-foreground">
                {zh ? '未帶入選取內容。請只選取一段不超過 12,000 字的片段，勿選整份檔案。' :
                  'Selection omitted. Select one excerpt of at most 12,000 characters, short of the full file.'}
              </p>
            )}
            <label className="flex min-h-11 items-start gap-3 leading-5">
              <Checkbox className="mt-0.5 shrink-0" checked={consent} disabled={!canConsent}
                onCheckedChange={v => setConsent(v === true)} />
              <span>{zh ? '我已確認有權分享上方指令與片段，已移除私人及敏感資料，並同意傳送至 OpenAI。' :
                'I have permission to share the instructions and excerpt above, have removed private and sensitive data, and agree to send them to OpenAI.'}</span>
            </label>
            {uncertain && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {!uncertain && (whole || oversize || error) && <p className="text-sm text-destructive [overflow-wrap:anywhere]" role="alert">
              {whole ? (zh ? '請只提供片段，勿傳送整份文件。' : 'Send an excerpt only, not a complete document.') :
                oversize ? (zh ? '指令或片段超過上限，請縮短後再送出。' : 'Shorten the instructions or excerpt to fit the limits.') : error}
            </p>}
            {error && <button className="justify-self-start underline underline-offset-4 max-sm:min-h-11" onClick={() => resetInput(true)}>
              {zh ? '清除這次輸入，重新開始' : 'Discard input and start over'}
            </button>}
            <div className="flex flex-wrap justify-between gap-2">
              <Button className="max-sm:h-11" variant="outline" disabled={!instruction.trim() && !text.trim()}
                onClick={() => void copy([instruction, text].filter(Boolean).join('\n\n'))}>
                <Copy />{zh ? '複製輸入內容' : 'Copy input'}
              </Button>
              <Button className="max-sm:h-11" disabled={!ready} onClick={() => void submit()}>
                {busy ? <Spinner /> : <Send />}{zh ? '產生建議' : 'Generate'}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
