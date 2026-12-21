// LaTeX Workspace · 2026-12-21
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Copy } from 'lucide-react'
import type { ProofView } from '@coltex/shared'
import { request } from '@/lib/api'
import {
  baseline, editionSummary, initialScope, previousEdition, reviewSummary, scopes, type Scope, type Summary,
} from './change-summary'
import './change-summary.css'

type Props = { view: ProofView; base: string; actorId?: string; zh: boolean }
type Preview = { view: ProofView; scope: Scope; manual?: boolean }

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Also handles missing clipboard support on insecure origins.
    return false
  }
}

export function ChangeSummary(props: Props) {
  const { view, base, actorId } = props
  if (!view.edition || view.role === 'viewer') return null
  return <Changes key={[base, view.edition.id, view.role, actorId].join(':')} {...props}/>
}

function Changes({ view, base, actorId, zh }: Props) {
  const [start] = useState(() => baseline(view.notes))
  const [state, setState] = useState<'idle' | 'copying' | 'copied'>('idle')
  // Capture the same snapshot for preview and copy, even if the page polls mid-selection.
  const [preview, setPreview] = useState<Preview>()
  const scope = useMemo(() => initialScope(view.notes, start, actorId), [view.notes, start, actorId])
  const previewScope:Scope = !view.notes.length && previousEdition(view) ? 'editions' : scope
  const title = zh ? '複製變更' : 'Copy changes'
  const options = zh ? '預覽及選擇範圍' : 'Preview and choose scope'
  useEffect(() => {
    if (state !== 'copied') return
    const timer = setTimeout(() => setState('idle'), 2500)
    return () => clearTimeout(timer)
  }, [state])
  async function quickCopy() {
    // Older activity and other people's comments require an explicit preview.
    if (scope !== 'visit') {
      setPreview({view,scope:previewScope})
      return
    }
    const result = reviewSummary(view, scope, start, actorId, zh)
    if ('issue' in result) {
      setPreview({ view, scope })
      return
    }
    setState('copying')
    const ok = await copy(result.text)
    setState(ok ? 'copied' : 'idle')
    if (!ok) setPreview({ view, scope, manual: true })
  }
  const hint = title + ' · ' + (scope==='visit' ? scopes.visit[zh ? 0 : 1] : zh?'先預覽':'Preview first')
  return <>
    <div className="pw-copy">
      <button type="button" aria-label={hint} title={hint} disabled={state === 'copying'} onClick={quickCopy}>
        {state === 'copied' ? <Check/> : <Copy/>}<span>{title}</span>
      </button>
      <button type="button" aria-label={options} title={options} aria-haspopup="dialog" disabled={state === 'copying'}
        onClick={() => setPreview({view,scope:previewScope})}><ChevronDown/></button>
      <span role="status">{state === 'copied' && (zh ? '已複製' : 'Copied')}</span>
    </div>
    {preview && <PreviewDialog {...preview} start={start} base={base} actorId={actorId} zh={zh}
      close={() => setPreview(undefined)}/>}
  </>
}

function PreviewDialog({ view, scope: initial, manual, start, base, actorId, zh, close }:
  Props & Preview & {start: ReturnType<typeof baseline>; close: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const [scope, select] = useState<Scope>(initial)
  const [state, setState] = useState<'idle' | 'copying' | 'copied' | 'manual'>(manual ? 'manual' : 'idle')
  const [comparison, setComparison] = useState<Summary>()
  const previous = previousEdition(view)
  const result = useMemo(() => scope === 'editions' ? comparison : reviewSummary(view, scope, start, actorId, zh),
    [scope, comparison, view, start, actorId, zh])
  const text = result && 'text' in result ? result.text : ''
  const lang = zh ? 0 : 1
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  useEffect(() => {
    if (state !== 'manual') return
    field.current?.focus()
    field.current?.select()
  }, [state])
  useEffect(() => {
    if (scope !== 'editions' || !previous) return
    const controller = new AbortController()
    const { signal } = controller
    request<ProofView>(base + '?edition=' + encodeURIComponent(previous.id), { signal })
      .then(old => { if (!signal.aborted) setComparison(editionSummary(view, old, zh)) })
      .catch(() => { if (!signal.aborted) setComparison({ issue: 'unavailable' }) })
    return () => controller.abort()
  }, [scope, previous, base, view, zh])
  const messages = {
    empty: scope === 'editions' ? ['兩版的文章文字相同。', 'The article text is unchanged.']
      : ['此範圍還沒有審閱紀錄。', 'No review activity in this scope.'],
    large: ['內容或差異過多，請縮小範圍或分別查看原文。', 'Too much text or too many changes. Choose a smaller scope or review each edition.'],
    unsupported: ['有版本缺少可比較的文章文字，請查看 PDF。', 'Article text is unavailable for one or both editions. Check the PDFs.'],
    unavailable: ['無法讀取此範圍，請重新整理後再試。', 'Cannot read this scope. Refresh and try again.'],
  }
  async function copyPreview() {
    setState('copying')
    setState(await copy(text) ? 'copied' : 'manual')
  }
  return <dialog ref={dialog} className="pw-dialog pw-summary" aria-labelledby="pw-summary-title"
    onCancel={e => { e.preventDefault(); close() }}>
    <h2 id="pw-summary-title">{zh ? '複製變更' : 'Copy changes'}</h2>
    <label>{zh ? '範圍' : 'Scope'}
      <select value={scope} disabled={state === 'copying'} onChange={e => {
        setState('idle')
        setComparison(undefined)
        select(e.target.value as Scope)
      }}>
        {actorId && <option value="visit">{scopes.visit[lang]}</option>}
        {actorId && <option value="mine">{scopes.mine[lang]}</option>}
        <option value="all">{scopes.all[lang]}</option>
        {previous && <option value="editions">{scopes.editions[lang]} ({previous.number} → {view.edition?.number})</option>}
      </select>
    </label>
    {scope === 'visit' && <p>{zh ? '只列出這次開啟此版後你的審閱活動。重新整理後會重新計算。'
      : 'Includes your activity since opening this edition. Refreshing starts a new visit.'}</p>}
    {scope === 'editions' && <p>{zh ? '比較送審文章的文字段落。公式、圖表和排版請查看 PDF。'
      : 'Compares article paragraphs. Check the PDFs for equations, figures, tables and layout.'}</p>}
    {text ? <>
      <textarea key={scope} ref={field} readOnly rows={9} value={text} aria-label={zh ? '變更預覽' : 'Changes preview'}/>
      <p>{zh ? '只複製到剪貼簿。分享前請核對引文與留言是否含有敏感資訊。'
        : 'Clipboard only. Check quotes and comments for sensitive information before sharing.'}</p>
    </> : <p role="status">{result && 'issue' in result ? messages[result.issue][lang] : zh ? '讀取中…' : 'Loading…'}</p>}
    <div role="status">
      {state === 'manual' && (zh ? '無法寫入剪貼簿，請長按預覽或按 Ctrl/Cmd+C 手動複製。'
        : 'Clipboard unavailable. Long press the preview or use Ctrl/Cmd+C to copy.')}
      {state === 'copied' && (zh ? '已複製' : 'Copied')}
    </div>
    <footer>
      <button type="button" onClick={close}>{zh ? '關閉' : 'Close'}</button>
      <button type="button" className="pw-primary" disabled={!text || state === 'copying'} onClick={copyPreview}>
        <Copy/>{zh ? '複製' : 'Copy'}</button>
    </footer>
  </dialog>
}
