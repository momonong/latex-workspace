import { useEffect, useRef, useState } from 'react'
import { OUTPUT, type CompileResult, type ProjectSummary } from '@coltex/shared'
import { ExternalLink, Play } from 'lucide-react'
import { api, request } from '../lib/api.ts'
import { getLocale, intlLocale } from '../lib/i18n.ts'
import { Button } from './ui/button.tsx'
import { Spinner } from './ui/spinner.tsx'
import { PdfViewer } from './PdfViewer.tsx'

type References = {
  unique_entries: number; unique_citations: number; missing_count: number; duplicate_count: number
  missing: { key: string; path: string }[]
  duplicates: { key: string; first: { path: string }; duplicate: { path: string } }[]
}
type Props = { drafts: ProjectSummary[]; columns: string; blocked?: string }

export function DraftReferences({ drafts, columns }: Props) {
  const zh = getLocale() === 'zh-TW'
  const [data, setData] = useState<(References | null)[]>()
  useEffect(() => {
    const scope = new AbortController()
    void Promise.all(drafts.map(d => request<References>('/api/projects/' + d.id + '/drafts/bibliography',
      { signal: scope.signal }).catch(() => null))).then(values => {
      if (!scope.signal.aborted) setData(values)
    })
    return () => scope.abort()
  }, [drafts])
  return <div className="min-h-0 overflow-auto">
    <p className="border-b px-5 py-3 text-sm text-muted-foreground">{zh
      ? '掃描各版所有 TeX 與 BibTeX 檔案的字面引用，包含未使用的檔案。各列前 30 筆，請以編譯結果核對。'
      : 'Literal keys across all TeX and BibTeX files, including unused files. Up to 30 examples per issue. Compile to verify.'}</p>
    <div className={columns}>
      {drafts.map((d, i) => {
        const r = data?.[i]
        return <section className="min-w-0 space-y-4 p-5 wrap-anywhere" key={d.id}>
          <h3 className="font-semibold">{d.draft?.label}</h3>
          {!data ? <Spinner /> : !r ? <p role="alert">{zh ? '無法掃描此版本。請檢查權限或檔案大小。' : 'Scan unavailable. Check access and file sizes.'}</p> : <>
            <p className="tabular-nums">{zh ? r.unique_citations + ' 個引用鍵，' + r.unique_entries + ' 筆文獻' :
              r.unique_citations + ' cited keys, ' + r.unique_entries + ' entries'}</p>
            <h4 className="border-t pt-3 font-medium">{zh ? '找不到的引用' : 'Missing keys'} · {r.missing_count}</h4>
            {r.missing.map(m => <p key={m.key}><code>{m.key}</code><br /><span className="text-muted-foreground">{m.path}</span></p>)}
            <h4 className="border-t pt-3 font-medium">{zh ? '重複的文獻鍵' : 'Duplicate entries'} · {r.duplicate_count}</h4>
            {r.duplicates.map((m, j) => <p key={j}><code>{m.key}</code><br />
              <span className="text-muted-foreground">{m.first.path} · {m.duplicate.path}</span></p>)}
          </>}
        </section>
      })}
    </div>
  </div>
}

type Build = { result: CompileResult; at: Date }
export function DraftBuilds({ drafts, columns, blocked }: Props) {
  const zh = getLocale() === 'zh-TW'
  const [results, setResults] = useState<Record<string, Build | null>>({})
  const [active, setActive] = useState('')
  const [zoom, setZoom] = useState('100%')
  const run = useRef(0)
  const paused = useRef(blocked)
  paused.current = blocked
  useEffect(() => () => { run.current++ }, [])

  async function compile(all: ProjectSummary[]) {
    if (active || blocked) return
    const ticket = ++run.current
    for (const d of all) {
      if (paused.current) break
      setActive(d.id)
      let build: Build | null = null
      try {
        const result = await api.compile(d.id)
        build = { result, at: new Date() }
      } catch { /* A missing response must not display a previous PDF. */ }
      if (ticket !== run.current) return
      setResults(last => ({ ...last, [d.id]: build }))
      if (!build) break
    }
    setActive('')
  }
  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
      <p className="text-muted-foreground">{zh ? '逐版編譯，顯示當次輸出。之後的修改不會自動更新這裡的 PDF。' :
        'Builds run in sequence. PDFs show that run only and do not follow later edits.'}</p>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label={zh ? 'PDF 縮放' : 'PDF zoom'} value={zoom} onChange={e => setZoom(e.target.value)}
          className="h-9 rounded-lg border bg-background px-2 text-foreground max-sm:h-11">
          <option value="100%">{zh ? '符合欄寬' : 'Fit width'}</option>
          <option>150%</option>
          <option>200%</option>
          <option>250%</option>
        </select>
        <Button variant="outline" className="max-sm:h-11" disabled={!!active || !!blocked} onClick={() => void compile(drafts)}>
          {active ? <Spinner /> : <Play />}{zh ? '依序編譯全部' : 'Compile all in order'}
        </Button>
      </div>
    </div>
    <div className={columns + ' min-h-0 flex-1 overflow-auto md:grid-rows-[minmax(0,1fr)]'}>
      {drafts.map(d => {
        const pending = active === d.id
        const build = pending ? undefined : results[d.id]
        const r = build?.result
        const issues = r?.diagnostics.filter(x => x.level === 'error' || x.level === 'warning') ?? []
        const pdf = r?.outputFiles.includes(OUTPUT.pdf) ? api.buildUrl(d.id, r.buildId, OUTPUT.pdf) : undefined
        const label = d.draft?.label
        return <section key={d.id} className="flex min-h-0 min-w-0 flex-col max-md:h-[70dvh]">
          <div className="max-h-[45%] shrink-0 space-y-1 overflow-auto border-b px-4 py-2 wrap-anywhere">
            <div className="flex items-center justify-between gap-2">
              <h3 className="truncate font-semibold" title={label}>{label}</h3>
              <Button variant="ghost" className="max-sm:h-11" disabled={!!active || !!blocked}
                aria-label={(zh ? '編譯版本 ' : 'Compile version ') + label} onClick={() => void compile([d])}>
                {pending ? <Spinner /> : <Play />}{zh ? '編譯' : 'Compile'}
              </Button>
            </div>
            <p className="text-xs tabular-nums text-muted-foreground">{d.rootFile} · {d.engine}</p>
            {build && r && <>
              <p className="flex flex-wrap items-center gap-2 tabular-nums">
                <strong className={r.status === 'success' ? '' : 'text-destructive'}>
                  {r.status === 'success' ? zh ? '成功' : 'Success' : r.status === 'timeout' ? zh ? '逾時' : 'Timed out' : zh ? '編譯失敗' : 'Failed'}
                </strong>
                {build.at.toLocaleTimeString(intlLocale())} · {(r.durationMs / 1000).toFixed(1)} s
                {pdf && <a className="inline-flex items-center gap-1 underline underline-offset-4" href={pdf} target="_blank" rel="noreferrer">
                  PDF <ExternalLink className="size-3.5" /></a>}
              </p>
              {issues.length > 0 && <details>
                <summary className="cursor-pointer py-1">{zh ? '錯誤與警告' : 'Errors and warnings'} · {issues.length}</summary>
                {issues.slice(0, 30).map((d, i) => <p key={i} className="py-1 text-xs">{d.file} {d.line} {d.message}</p>)}
              </details>}
            </>}
          </div>
          <div className="relative grid min-h-0 flex-1 place-items-center overflow-auto bg-muted/40 text-center text-sm text-muted-foreground">
            {pdf ? <div className="absolute inset-y-0 left-0" style={{ width: zoom }}><PdfViewer key={pdf} url={pdf} /></div> : pending ? <Spinner /> :
              build === null ? (zh ? '未收到結果，請先檢查該版。' : 'Result unknown. Check this version.') :
              build ? (zh ? '本次沒有 PDF' : 'No PDF for this build') : (zh ? '編譯後在這裡比對 PDF' : 'Compile to compare PDFs here')}
          </div>
        </section>
      })}
    </div>
  </div>
}
