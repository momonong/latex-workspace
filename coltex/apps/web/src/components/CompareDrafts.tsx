import { useEffect, useMemo, useRef, useState } from 'react'
import { diffChars, diffWordsWithSpace } from 'diff'
import { ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, Plus, RefreshCw, X } from 'lucide-react'
import type { ProjectSummary } from '@coltex/shared'
import { ApiError, request } from '../lib/api.ts'
import { getLocale, t } from '../lib/i18n.ts'
import { adoptionRequest, alignComparisons, changedGroup, type Choice, type Comparison, type Passage } from './draft-comparison.ts'
import { DraftBuilds, DraftReferences } from './DraftChecks.tsx'
import { Button } from './ui/button.tsx'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.tsx'
import { Spinner } from './ui/spinner.tsx'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs.tsx'

const pick = 'h-9 min-w-0 rounded-lg border bg-background px-2 text-sm text-foreground max-sm:h-11'
const pageSize = 20
const draftsUrl = (id: string) => '/api/projects/' + id + '/drafts/'
const post = (payload: unknown): RequestInit => ({
  method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
})

function difference(before: string, after: string) {
  if (before === after || before.length + after.length > 8000) return
  const diff = /[\u3400-\u9fff]/u.test(before + after) ? diffChars : diffWordsWithSpace
  return diff(before, after, { maxEditLength: 200 })
}

function Highlight({ passage, original = false }: { passage: Passage; original?: boolean }) {
  const { before, after } = passage
  const parts = useMemo(() => difference(before, after), [before, after])
  const text = original ? before : after
  if (!text) return <span className="text-muted-foreground">—</span>
  const tone = original ? 'bg-rose-100 text-rose-950 dark:bg-rose-950 dark:text-rose-100' :
    'bg-emerald-100 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100'
  if (!parts) return before === after ? text : <mark className={tone}>{text}</mark>
  return parts.map((p, i) => (original ? p.added : p.removed) ? null : p.added || p.removed ?
    <mark key={i} className={tone}>{p.value}</mark> : p.value)
}

// When both alternatives edit different words, mark their union on the left.
function CurrentText({ passage, choices }: { passage: Passage; choices: (Choice | undefined)[] }) {
  const changes = choices.filter(c => c && c.passage.kind !== 'same')
  if (changes.length < 2) return <Highlight passage={changes[0]?.passage ?? passage} original />
  const { before } = passage
  const ranges: [number, number][] = []
  for (const choice of changes) {
    const parts = difference(before, choice!.passage.after)
    if (!parts) return <Highlight passage={choice!.passage} original />
    let at = 0
    for (const part of parts) {
      if (part.added) continue
      if (part.removed) ranges.push([at, at + part.value.length])
      at += part.value.length
    }
  }
  let at = 0
  const output = []
  for (const [start, end] of ranges.sort((x, y) => x[0] - y[0])) {
    if (end <= at) continue
    if (start > at) output.push(before.slice(at, start))
    output.push(<mark key={end} className="bg-rose-100 text-rose-950 dark:bg-rose-950 dark:text-rose-100">{before.slice(Math.max(start, at), end)}</mark>)
    at = end
  }
  return <>{output}{before.slice(at)}</>
}

function reasonText(reason: Passage['reason'], zh: boolean) {
  switch (reason) {
    case 'syntax': return zh ? '含受保護的 LaTeX 結構，請手動核對' : 'Protected LaTeX. Review manually.'
    case 'ambiguous': return zh ? '位置不明確，請手動核對' : 'Ambiguous position. Review manually.'
    case 'size': return zh ? '超出逐段比對上限' : 'Beyond the paragraph comparison limit'
    case 'unsupported': return zh ? '這類檔案只供比對' : 'Compare only for this file'
    default: return ''
  }
}

type Props = { initialPath?: string; initialIds?: string[]; current: string; versions: ProjectSummary[]; blocked?: string; onClose: () => void }
export function CompareDrafts({ initialPath, initialIds, current, versions, blocked, onClose }: Props) {
  const zh = getLocale() === 'zh-TW'
  const target = versions.find(v => v.id === current)!
  const others = versions.filter(v => v.id !== current)
  const [ids, setIds] = useState(() => initialIds ?? [others[0]!.id])
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState('text')
  const [path, setPath] = useState<string | undefined>(initialPath)
  const [notice, setNotice] = useState('')
  const drafts = useMemo(() => [target, ...ids.map(id => versions.find(v => v.id === id)!)], [target, ids, versions])
  const columns = 'grid grid-cols-1 divide-y md:divide-x md:divide-y-0 ' + (ids.length === 2 ? 'md:grid-cols-3' : 'md:grid-cols-2')
  const session = ids.join(':') + ':' + revision
  const refresh = () => { setNotice(''); setRevision(r => r + 1) }
  function select(next: string[]) {
    if (busy) return
    setIds(next)
    setPath(undefined)
    setNotice('')
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
    <DialogContent showCloseButton={false}
      className="flex h-dvh max-h-dvh max-w-full flex-col gap-0 overflow-auto rounded-none p-0 sm:h-[92dvh] sm:max-w-[min(96vw,1440px)] sm:rounded-xl">
      <div className="flex items-center justify-between gap-2 px-4 py-3 sm:px-6">
        <div className="min-w-0">
          <DialogTitle className="text-lg font-semibold">{zh ? '比較版本' : 'Compare versions'}</DialogTitle>
          <DialogDescription className="mt-0.5 truncate" title={target.name}>{target.name}</DialogDescription>
        </div>
        <div className="flex gap-1">
          <Button variant="ghost" className="max-sm:size-11" disabled={busy} aria-label={zh ? '重新比對' : 'Refresh comparison'} onClick={refresh}>
            <RefreshCw /><span className="max-sm:hidden">{zh ? '重新比對' : 'Refresh comparison'}</span>
          </Button>
          <Button variant="ghost" size="icon" className="max-sm:size-11" disabled={busy} aria-label={t('Close')} onClick={onClose}><X /></Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-y bg-muted/40 px-4 py-2 sm:px-6">
        <span className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-muted-foreground">{zh ? '目前版本' : 'Current'}</span>
          <strong className="max-w-40 truncate" title={target.draft?.label}>{target.draft?.label}</strong>
        </span>
        <span className="text-muted-foreground">{zh ? '比對' : 'with'}</span>
        {ids.map((id, i) => <span key={i} className="flex min-w-0 items-center gap-1">
          <select className={pick + ' max-w-44'} value={id} disabled={busy}
            aria-label={(zh ? '比較來源 ' : 'Compare with ') + (i + 1)} onChange={e => select(ids.map((s, j) => j === i ? e.target.value : s))}>
            {others.filter(v => v.id === id || !ids.includes(v.id)).map(v =>
              <option key={v.id} value={v.id}>{v.draft?.label}</option>)}
          </select>
          {i > 0 && <Button size="icon" variant="ghost" className="max-sm:size-11" disabled={busy}
            aria-label={zh ? '移除第三版' : 'Remove third version'} onClick={() => select(ids.slice(0, 1))}><X /></Button>}
        </span>)}
        {ids.length < 2 && others.length > 1 && <Button variant="ghost" className="max-sm:h-11" disabled={busy}
          onClick={() => select([...ids, others.find(v => !ids.includes(v.id))!.id])}>
          <Plus />{zh ? '加入第三版' : 'Add third version'}
        </Button>}
      </div>
      {blocked && <p role="status" className="border-b px-5 py-2">{blocked}</p>}
      {notice && <p role="status" className="flex min-w-0 items-center gap-2 border-b bg-muted/50 px-5 py-2 wrap-anywhere">
        <Check className="size-4 shrink-0" />{notice}</p>}
      <Tabs value={mode} onValueChange={value => { if (!busy) { setNotice(''); setMode(value) } }} className="min-h-96 flex-1 gap-0">
        <div className="border-b px-3 sm:px-5">
          <TabsList variant="line" className="max-w-full gap-2 group-data-horizontal/tabs:h-11">
            <TabsTrigger value="text" disabled={busy}>{zh ? '段落差異' : 'Text'}</TabsTrigger>
            <TabsTrigger value="build" disabled={busy}>{zh ? 'PDF 與編譯' : 'PDF & build'}</TabsTrigger>
            <TabsTrigger value="bib" disabled={busy}>{zh ? '引用檢查' : 'Citations'}</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="text" className="flex min-h-0 flex-col data-[state=inactive]:hidden">
          <Paragraphs key={ids.join(':')} {...{ drafts, columns, path, setPath, blocked, busy, setBusy, revision }} onApplied={() => {
            setNotice(zh ? '已更新目前版本。可從歷史紀錄還原，PDF 需重新編譯。' :
              'Current version updated. Restore from history if needed. Recompile for a new PDF.')
            setRevision(r => r + 1)
          }} />
        </TabsContent>
        <TabsContent value="build" forceMount className="flex min-h-0 flex-col data-[state=inactive]:hidden">
          <DraftBuilds key={session} {...{ drafts, columns, blocked }} />
        </TabsContent>
        <TabsContent value="bib" className="flex min-h-0 flex-col data-[state=inactive]:hidden">
          <DraftReferences key={session} {...{ drafts, columns }} />
        </TabsContent>
      </Tabs>
    </DialogContent>
  </Dialog>
}

type TextProps = {
  revision: number
  drafts: ProjectSummary[]; columns: string; path?: string; setPath: (path: string) => void
  blocked?: string; busy: boolean; setBusy: (busy: boolean) => void; onApplied: () => void
}

function Paragraphs({ drafts, columns, path, setPath, blocked, busy, setBusy, onApplied, revision }: TextProps) {
  const zh = getLocale() === 'zh-TW'
  const [results, setResults] = useState<Comparison[]>()
  const [issue, setIssue] = useState('')
  const [onlyChanges, setOnlyChanges] = useState(true)
  const [page, setPage] = useState(0)
  const [choice, setChoice] = useState<Choice>()
  const pending = useRef(false)
  const target = drafts[0]!
  const sources = drafts.slice(1)
  const list = useRef<HTMLDivElement>(null)
  const resume = useRef(0)
  const failed = zh ? '無法完成比對，請確認兩版的權限與檔案大小。' : 'Comparison failed. Check access and file sizes.'
  const stale = zh ? '版本已變更。請重新比對並確認要採用的段落。' : 'Versions changed. Refresh the comparison and review the passage again.'
  useEffect(() => {
    const scope = new AbortController()
    setIssue('')
    setResults(undefined)
    setChoice(undefined)
    void Promise.all(drafts.slice(1).map(v => request<Comparison>(draftsUrl(target.id) + 'compare',
      { ...post({ other: v.id, path }), signal: scope.signal }))).then(values => {
      if (!scope.signal.aborted) setResults(values)
    }, () => { if (!scope.signal.aborted) setIssue(failed) })
    return () => scope.abort()
  }, [drafts, path, target.id, failed, revision])
  const files = useMemo(() => {
    const choices = new Map<string, boolean>()
    for (const result of results ?? []) for (const file of result.files) {
      choices.set(file.path, !!choices.get(file.path) || file.status !== 'same')
    }
    return [...choices].sort(([a], [b]) => a.localeCompare(b))
  }, [results])
  const currentPath = results?.[0]?.path
  const unavailable = results?.some(r => r.files.some(f => f.path === currentPath && !f.text))
  const groups = useMemo(() => results && !unavailable ? alignComparisons(results) : null, [results, unavailable])
  const changes = useMemo(() => groups?.filter(changedGroup) ?? [], [groups])
  const rows = onlyChanges ? changes : groups ?? []
  const pages = Math.ceil(rows.length / pageSize)
  useEffect(() => {
    if (!results) return
    if (page && page >= pages) setPage(Math.max(0, pages - 1))
    if (list.current) list.current.scrollTop = resume.current
    resume.current = 0
  }, [page, pages, onlyChanges, results])

  async function adopt() {
    if (pending.current || busy || !choice || blocked || !results || !groups || issue) return
    const payload = adoptionRequest(results[choice.version]!, sources[choice.version]!.id, choice.index)
    if (!payload || payload.path !== currentPath || (path && payload.path !== path)) return
    pending.current = true
    setBusy(true)
    try {
      const receipt = await request<{ ok: boolean }>(draftsUrl(target.id) + 'adopt', post(payload))
      if (!receipt.ok) throw new Error()
      resume.current = list.current?.scrollTop ?? 0
      setResults(undefined)
      onApplied()
    } catch (error) {
      setIssue(error instanceof ApiError && error.status === 409 ? stale : error instanceof ApiError && [400,403,404].includes(error.status) ?
        failed : zh ? '無法確認採用結果。先核對目前版本和歷史紀錄，請勿重送。' :
          'Outcome unknown. Check the current version and history before retrying.')
    } finally {
      setChoice(undefined)
      setBusy(false)
      pending.current = false
    }
  }

  if (issue) return <p role="alert" className="p-6 text-destructive">{issue}</p>
  if (!results) return <div className="grid flex-1 place-items-center"><Spinner /></div>
  const action = (kind: Passage['kind']) => kind === 'insert' ? zh ? '加入此段' : 'Insert paragraph' :
    kind === 'delete' ? zh ? '移除此段' : 'Remove paragraph' : zh ? '採用此段' : 'Use paragraph'
  const first = (page * pageSize)
  return <>
    <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 sm:px-6">
      <select value={currentPath ?? ''} disabled={!files.length || busy} aria-label={zh ? '比較檔案' : 'Compare file'}
        onChange={e => { setPage(0); setPath(e.target.value) }} className={pick + ' max-w-full sm:max-w-80'}>
        {!files.some(([file]) => file === currentPath) && <option value={currentPath ?? ''} disabled>{currentPath}</option>}
        {files.map(([file, changed]) => <option key={file} value={file}>{changed ? '● ' : ''}{file}</option>)}
      </select>
      {groups && <span className="text-sm tabular-nums text-muted-foreground">{zh ? changes.length + ' 處差異' : changes.length + (changes.length === 1 ? ' difference' : ' differences')}</span>}
      <label className="ml-auto inline-flex min-h-9 cursor-pointer items-center gap-2 max-sm:min-h-11">
        <input type="checkbox" className="size-4 accent-primary" checked={onlyChanges}
          onChange={e => { setOnlyChanges(e.target.checked); setPage(0) }} />
        {zh ? '只看差異' : 'Changes only'}
      </label>
    </div>
    {(unavailable || results.some(r => !r.targetHash || !r.sourceHash)) && <div className="border-b px-4 py-2 text-sm wrap-anywhere">
      {sources.map((v, i) => {
        const status = results[i]!.files.find(f => f.path === currentPath)?.status
        const text = status === 'same' ? zh ? '檔案相同' : 'Identical file' : status === 'changed' ? zh ? '檔案不同' : 'Different file' :
          status === 'source-only' ? zh ? '目前版本缺少此檔案' : 'Absent in current version' :
          status === 'target-only' ? zh ? '來源缺少此檔案' : 'Absent in source' : zh ? '兩版皆無此檔案' : 'Absent in both'
        return <p key={v.id}>{v.draft?.label} · {text}</p>
      })}
    </div>}
    {unavailable || !currentPath ? <p className="p-6">{zh ? '此檔案缺少可比對的文字，或超出大小限制。' : 'No comparable text or file too large.'}</p> :
      !groups ? <p className="p-6" role="alert">{stale}</p> :
      !rows.length ? <p className="p-6">{zh ? '這個檔案沒有段落差異。' : 'No paragraph differences in this file.'}</p> :
      <div className="min-h-0 flex-1 overflow-auto" ref={list}>
        <div className={columns + ' sticky top-0 z-10 border-b bg-muted max-md:hidden'}>
          {drafts.map((d, i) => <h3 key={d.id} className="truncate px-5 py-3 font-semibold" title={d.draft?.label}>
            {d.draft?.label} <span className="ml-2 text-xs font-normal text-muted-foreground">
              {!i ? zh ? '目前版本' : 'Current' : zh ? '比較來源' : 'Source'}</span></h3>)}
        </div>
        {rows.slice(first, first + pageSize).map((group, j) => {
          return <div key={first + j} className={columns + ' border-b max-md:border-b-4'}>
            {drafts.map((d, i) => {
              const c = i ? group.choices[i - 1] : undefined
              const p = i ? c?.passage : group.original
              const line = p && (i ? p.otherLine : p.line)
              const canUse = c && adoptionRequest(results[c.version]!, d.id, c.index)
              return <section key={d.id} className="flex min-w-0 flex-col gap-2 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
                  <span className="truncate font-semibold text-foreground md:hidden">{d.draft?.label}</span>
                  {line && <span className="tabular-nums">{zh ? '第 ' + line + ' 行' : 'Line ' + line}</span>}
                  {i > 0 && p && <span>{p.kind === 'insert' ? zh ? '新增' : 'Added' : p.kind === 'delete' ? zh ? '刪除' : 'Removed' :
                    p.kind === 'same' ? zh ? '相同' : 'Same' : zh ? '改寫' : 'Changed'}</span>}
                </div>
                <p className="select-text text-base leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {!p ? <span className="text-muted-foreground">—</span> : i ? <Highlight passage={p} /> :
                    <CurrentText passage={p} choices={group.choices} />}
                </p>
                {canUse ? <Button variant="outline" className="mt-auto max-w-full self-start max-sm:h-11" disabled={!!blocked || busy}
                  onClick={() => setChoice(c)}><ArrowLeft className="max-md:rotate-90" />{action(p!.kind)}</Button> :
                  c && c.passage.reason && p?.kind !== 'same' && <p className="mt-auto text-xs leading-relaxed text-muted-foreground">
                    {reasonText(c.passage.reason, zh)}
                  </p>}
              </section>
            })}
          </div>
        })}
      </div>}
    <footer className="flex flex-wrap items-center justify-between gap-1 border-t px-4 py-2 text-xs text-muted-foreground">
      <span>{target.role === 'owner' ? zh ? '只改目前版本，採用前會保存歷史紀錄。' : 'Only the current version changes. History is saved first.' :
        zh ? '你可以比較，僅擁有者可採用段落。' : 'Compare only. The owner can apply changes.'}</span>
      {pages > 1 && <div className="flex items-center gap-2 tabular-nums">
        <Button size="icon" variant="ghost" disabled={!page} aria-label={zh ? '上一頁' : 'Previous page'} onClick={() => setPage(page - 1)}><ChevronLeft /></Button>
        {page + 1} / {pages}
        <Button size="icon" variant="ghost" disabled={page + 1 >= pages} aria-label={zh ? '下一頁' : 'Next page'} onClick={() => setPage(page + 1)}><ChevronRight /></Button>
      </div>}
    </footer>
    {choice && <Dialog open onOpenChange={open => { if (!open && !busy) setChoice(undefined) }}>
      <DialogContent showCloseButton={false} className="max-h-[92dvh] grid-cols-1 overflow-auto sm:max-w-2xl">
        <DialogTitle>{action(choice.passage.kind)}</DialogTitle>
        <DialogDescription className="wrap-anywhere">{currentPath} · {zh ? '第 ' + choice.passage.line + ' 行' : 'Line ' + choice.passage.line}</DialogDescription>
        <div className="flex flex-wrap items-center gap-2 font-semibold wrap-anywhere">{sources[choice.version]!.draft?.label}
          <ArrowRight className="size-4" />{target.draft?.label} ({zh ? '目前版本' : 'Current'})</div>
        <div className="space-y-2 whitespace-pre-wrap wrap-anywhere">
          <h4 className="text-xs font-medium text-muted-foreground">{zh ? '採用前' : 'Before'}</h4>
          <p><Highlight passage={choice.passage} original /></p>
          <h4 className="mt-4 text-xs font-medium text-muted-foreground">{zh ? '採用後' : 'After'}</h4>
          <p><Highlight passage={choice.passage} /></p>
        </div>
        {blocked && <p role="status">{blocked}</p>}
        <div className="flex flex-wrap justify-end gap-2 max-sm:[&_button]:h-11">
          <Button variant="outline" disabled={busy} onClick={() => setChoice(undefined)}>{t('Cancel')}</Button>
          <Button variant={choice.passage.kind === 'delete' ? 'destructive' : 'default'} disabled={busy || !!blocked} onClick={() => void adopt()}>
            {busy && <Spinner />}{choice.passage.kind === 'delete' ? zh ? '確認移除' : 'Confirm removal' : zh ? '確認採用' : 'Confirm adoption'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>}
  </>
}
