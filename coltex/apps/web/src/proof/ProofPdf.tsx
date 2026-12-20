// LaTeX Workspace · 2026-12-20 · PDF review of immutable editions.
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { ChevronLeft, ChevronRight, MessageSquarePlus, Minus, Plus, SquareDashed, X } from 'lucide-react'
import * as pdfjs from 'pdfjs-dist'
import { EventBus, PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import 'pdfjs-dist/web/pdf_viewer.css'
import './proof-pdf.css'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

type Rect = [number, number, number, number]
export type PdfAnchor = { page: number; rects: Rect[]; quote: string; kind: 'region' | 'text' }
type Props = {
  url: string
  zh: boolean
  onSelect?: (anchor: PdfAnchor) => void
  focus?: PdfAnchor | null
  positionKey: string
}

type Point = { page: number; x: number; y: number }
type Bookmark = Point & { zoom: number | 'page-width' }
type SelectionResult = PdfAnchor | 'multiple' | 'large' | null

const unit = (value: number) => Math.min(1, Math.max(0, value))
const pageOf = (node: Node) =>
  (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('.page[data-page-number]')
const sheet = (viewer: PDFViewer, page: number): HTMLElement | undefined => viewer.getPageView(page - 1)?.div

function bookmark(key: string): Bookmark | null {
  try {
    const saved: Bookmark | null = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (saved && Number.isInteger(saved.page) && saved.page >= 1 &&
      Number.isFinite(saved.x) && Number.isFinite(saved.y) &&
      (saved.zoom === 'page-width' || (Number.isFinite(saved.zoom) && saved.zoom >= 0.1 && saved.zoom <= 5))) {
      return saved
    }
  } catch {
    console.warn('Could not read PDF reading position')
  }
  return null
}

// The displayed (already rotated) page is the coordinate frame for every anchor.
function point(page: HTMLElement, x: number, y: number): Point {
  const box = page.getBoundingClientRect()
  return { page: Number(page.dataset.pageNumber), x: unit((x - box.left) / box.width), y: unit((y - box.top) / box.height) }
}

function region(a: Point, b: Point): PdfAnchor {
  return {
    kind: 'region', page: a.page, quote: '',
    rects: [[Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)]],
  }
}

function selectedText(container: HTMLElement): SelectionResult {
  const selection = document.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null
  const range = selection.getRangeAt(0)
  const page = pageOf(range.startContainer)
  if (!page || !container.contains(page)) return null
  if (page !== pageOf(range.endContainer)) return 'multiple'
  const text = page.querySelector('.textLayer')
  if (!text?.contains(range.commonAncestorContainer)) return null
  const quote = selection.toString().trim()
  if (!quote) return null
  if (quote.length > 4000) return 'large'
  const box = page.getBoundingClientRect()
  const rects: Rect[] = []
  for (const r of range.getClientRects()) {
    const x = unit((r.left - box.left) / box.width)
    const y = unit((r.top - box.top) / box.height)
    const right = unit((r.right - box.left) / box.width)
    const bottom = unit((r.bottom - box.top) / box.height)
    if (right <= x || bottom <= y) continue
    // A single line can include both span boxes and glyph boxes. Join only
    // touching runs on the same baseline, never the gap between columns.
    const previous = rects.at(-1)
    if (previous) {
      const [px, py, pw, ph] = previous
      const dy = Math.max(Math.abs(y - py), Math.abs(bottom - py - ph))
      const gap = Math.max(x - px - pw, px - right)
      if (dy <= Math.max(ph * 0.2, 1 / box.height) && gap * box.width <= 1) {
        const left = Math.min(px, x)
        const top = Math.min(py, y)
        rects[rects.length - 1] = [left, top, Math.max(right, px + pw) - left, Math.max(bottom, py + ph) - top]
        continue
      }
    }
    rects.push([x, y, right - x, bottom - y])
    if (rects.length > 100) return 'large'
  }
  return rects.length ? { kind: 'text', page: Number(page.dataset.pageNumber), rects, quote } : null
}

function useReader(url: string, key: string) {
  const container = useRef<HTMLDivElement>(null)
  const [viewer, setViewer] = useState<PDFViewer | null>(null)
  const [page, setPage] = useState(1)
  const [scale, setScale] = useState(0)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const el = container.current!
    const eventBus = new EventBus()
    const controller = new AbortController()
    const options = {
      eventBus, container: el, viewer: el.firstElementChild as HTMLDivElement,
      annotationMode: pdfjs.AnnotationMode.DISABLE,
      annotationEditorMode: pdfjs.AnnotationEditorType.DISABLE,
      abortSignal: controller.signal,
    }
    const pdf = new PDFViewer(options)
    const task = pdfjs.getDocument({
      url, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/',
      wasmUrl: '/pdfjs/wasm/', iccUrl: '/pdfjs/iccs/',
    })
    const saved = bookmark(key)
    let alive = true
    let ready = false
    let persist = true
    let timer: number | undefined
    let last: Bookmark | null = null
    const write = () => {
      window.clearTimeout(timer)
      if (!last || !persist) return
      try {
        localStorage.setItem(key, JSON.stringify(last))
      } catch {
        persist = false
        console.warn('Could not save PDF reading position')
      }
    }
    eventBus.on('updateviewarea', ({ location }: { location: { pageNumber: number } }) => {
      if (!alive || !ready || !el.clientWidth) return
      const page = sheet(pdf, location.pageNumber)
      if (!page?.clientHeight) return
      last = {
        page: location.pageNumber,
        x: unit((el.scrollLeft - page.offsetLeft) / page.clientWidth),
        y: unit((el.scrollTop - page.offsetTop) / page.clientHeight),
        zoom: pdf.currentScaleValue === 'page-width' ? 'page-width' : pdf.currentScale,
      }
      window.clearTimeout(timer)
      timer = window.setTimeout(write, 180)
    })
    eventBus.on('pagesinit', () => {
      if (!alive) return
      pdf.currentScaleValue = String(saved?.zoom ?? 'page-width')
      if (saved && saved.page <= pdf.pagesCount) {
        pdf.currentPageNumber = saved.page
        const target = sheet(pdf, saved.page)
        if (target) el.scrollTo(target.offsetLeft + target.clientWidth * unit(saved.x), target.offsetTop + target.clientHeight * unit(saved.y))
      }
      ready = true
      setScale(pdf.currentScale)
      setPage(pdf.currentPageNumber)
      setViewer(pdf)
    })
    eventBus.on('pagechanging', () => { if (alive) setPage(pdf.currentPageNumber) })
    eventBus.on('scalechanging', () => { if (alive) setScale(pdf.currentScale) })
    const error = () => { if (alive) setFailed(true) }
    eventBus.on('pagerendered', (e: { error?: unknown }) => { if (e.error) error() })
    task.promise.then(doc => {
      if (!alive) return
      pdf.setDocument(doc)
      return pdf.pagesPromise
    }).catch(error)
    const observer = new ResizeObserver(() => {
      if (ready && el.clientWidth && pdf.currentScaleValue === 'page-width') pdf.currentScaleValue = 'page-width'
    })
    observer.observe(el)
    window.addEventListener('pagehide', write)
    return () => {
      alive = false
      observer.disconnect()
      window.removeEventListener('pagehide', write)
      write()
      pdf.setDocument(null)
      controller.abort()
      void task.destroy()
    }
  }, [url, key, attempt])

  function retry() {
    setViewer(null)
    setFailed(false)
    setAttempt(value => value + 1)
  }
  return { container, viewer, page, scale, failed, retry }
}

// Keep the overlay outside .page. PDF.js recycles that element's children on zoom.
function Mark({ viewer, anchor }: { viewer: PDFViewer; anchor: PdfAnchor }) {
  const overlay = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const page = sheet(viewer, anchor.page)
    const el = overlay.current!
    if (!page) return
    const align = () => {
      Object.assign(el.style, {
        left: page.offsetLeft + 'px', top: page.offsetTop + 'px',
        width: page.clientWidth + 'px', height: page.clientHeight + 'px',
      })
    }
    align()
    const observer = new ResizeObserver(align)
    observer.observe(viewer.viewer!)
    observer.observe(page)
    viewer.eventBus.on('scalechanging', align)
    return () => {
      viewer.eventBus.off('scalechanging', align)
      observer.disconnect()
    }
  }, [viewer, anchor.page])
  return (
    <div ref={overlay} className="proof-pdf-overlay" aria-hidden="true">
      {anchor.rects.map(([x, y, w, h], index) => (
        <div className="proof-pdf-mark" data-kind={anchor.kind} key={index}
          style={{ left: x * 100 + '%', top: y * 100 + '%', width: w * 100 + '%', height: h * 100 + '%' }} />
      ))}
    </div>
  )
}

export function ProofPdf(props: Props) {
  return <Reader key={JSON.stringify([props.positionKey, props.url])} {...props} />
}

function Reader({ url, zh, onSelect, focus, positionKey }: Props) {
  const { container, viewer, page, scale, failed, retry } = useReader(url, 'proof.pdf.' + positionKey)
  const [selection, setSelection] = useState<SelectionResult>(null)
  const [drawing, setDrawing] = useState(false)
  const [start, setStart] = useState<Point | null>(null)
  const [cursor, setCursor] = useState<Point | null>(null)
  const [pageInput, setPageInput] = useState<string | null>(null)
  const editable = !!onSelect
  const active = editable && drawing
  const selected = typeof selection === 'object' ? selection : null
  const mark = active && cursor ? region(start ?? cursor, cursor) : focus
  const label = (cn: string, en: string) => zh ? cn : en

  useEffect(() => {
    if (!viewer || !editable || drawing) return
    const update = () => setSelection(selectedText(viewer.container))
    document.addEventListener('selectionchange', update)
    return () => document.removeEventListener('selectionchange', update)
  }, [viewer, editable, drawing])

  useLayoutEffect(() => {
    if (!viewer || !focus?.rects.length) return
    const target = sheet(viewer, focus.page)
    if (!target) return
    const [x, y, w, h] = focus.rects[0]!
    const el = viewer.container
    el.scrollTo(target.offsetLeft + (x + w / 2) * target.clientWidth - el.clientWidth / 2,
      target.offsetTop + (y + h / 2) * target.clientHeight - el.clientHeight / 2)
  }, [viewer, focus])

  function reset() {
    setDrawing(false)
    setStart(null)
    setCursor(null)
    if (selection) window.getSelection()?.removeAllRanges()
    setSelection(null)
  }

  function pick(end: Point) {
    if (!start || start.page !== end.page) {
      setStart(end)
      setCursor(end)
      return
    }
    const anchor = region(start, end)
    const [, , w, h] = anchor.rects[0]!
    const target = sheet(viewer!, start.page)!
    if (w * target.clientWidth < 4 || h * target.clientHeight < 4) return
    reset()
    onSelect?.(anchor)
  }

  function pointer(event: PointerEvent<HTMLDivElement>) {
    if (!active || !event.isPrimary) return
    const el = event.currentTarget
    if (event.type === 'pointerdown') {
      const target = pageOf(event.target as Node)
      if (event.button !== 0 || !target) return
      event.preventDefault()
      el.setPointerCapture(event.pointerId)
      const p = point(target, event.clientX, event.clientY)
      if (start?.page !== p.page) setStart(p)
      setCursor(p)
    } else if (start && el.hasPointerCapture(event.pointerId)) {
      const target = sheet(viewer!, start.page)!
      const end = point(target, event.clientX, event.clientY)
      setCursor(end)
      if (event.type === 'pointerup') pick(end)
    }
  }

  let hint = null
  if (active) hint = label('拖曳或點選兩個角，亦可用方向鍵與 Enter', 'Drag, tap two corners or use arrows and Enter')
  else if (selection === 'multiple') hint = label('請在同一頁內選字', 'Select text on one page at a time')
  else if (selection === 'large') hint = label('選取範圍過長，請縮短引文', 'Select a shorter passage')

  const regionLabel = active ? label('取消框選', 'Cancel selection') : label('框選圖表', 'Select region')
  const ready = !!viewer && !failed
  return (
    <section className="proof-pdf" aria-label={label('PDF 閱讀器', 'PDF reader')}
      onKeyDown={e => {
        if (e.key === 'Escape' && (active || selection)) reset()
      }}>
      {ready && (
        <div className="proof-pdf-tools">
          <div>
            <button type="button" title={label('上一頁', 'Previous page')} disabled={page <= 1}
              onClick={() => { reset(); viewer.currentPageNumber = page - 1 }}>
              <ChevronLeft aria-hidden="true" />
            </button>
            <input type="text" inputMode="numeric" aria-label={label('頁碼', 'Page number')}
              value={pageInput ?? page} onFocus={e => e.target.select()}
              onChange={e => setPageInput(e.target.value.replace(/\D/g, ''))}
              onKeyDown={e => {
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key === 'Escape') {
                  e.currentTarget.value = String(page)
                  e.currentTarget.blur()
                }
              }}
              onBlur={e => {
                const value = Number(e.currentTarget.value)
                setPageInput(null)
                if (value >= 1 && value <= viewer.pagesCount && value !== page) {
                  reset()
                  viewer.currentPageNumber = value
                }
              }} />
            <span>/ {viewer.pagesCount}</span>
            <button type="button" title={label('下一頁', 'Next page')} disabled={page >= viewer.pagesCount}
              onClick={() => { reset(); viewer.currentPageNumber = page + 1 }}>
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
          <div>
            <button type="button" title={label('縮小', 'Zoom out')} disabled={scale <= 0.1}
              onClick={() => { reset(); viewer.currentScale = Math.max(0.1, scale / 1.2) }}>
              <Minus aria-hidden="true" />
            </button>
            <button type="button" title={label('符合頁寬', 'Fit width')} aria-label={label('符合頁寬', 'Fit width')}
              onClick={() => { reset(); viewer.currentScaleValue = 'page-width' }}>
              {Math.round(scale * 100)}%
            </button>
            <button type="button" title={label('放大', 'Zoom in')} disabled={scale >= 5}
              onClick={() => { reset(); viewer.currentScale = Math.min(5, scale * 1.2) }}>
              <Plus aria-hidden="true" />
            </button>
          </div>
          {editable && (selected ?
            <button type="button" className="proof-pdf-action" onPointerDown={e => e.preventDefault()}
              onClick={() => { reset(); onSelect(selected) }}>
              <MessageSquarePlus aria-hidden="true" />{label('提出建議', 'Suggest')}
            </button> :
            <button type="button" aria-pressed={active} title={regionLabel} aria-label={regionLabel}
              onClick={() => {
                reset()
                if (!active) {
                  setDrawing(true)
                  container.current?.focus({ preventScroll: true })
                }
              }}>
              {active ? <X aria-hidden="true" /> : <SquareDashed aria-hidden="true" />}
              <span>{regionLabel}</span>
            </button>
          )}
        </div>
      )}
      {editable && hint && <div className="proof-pdf-hint" role="status">{hint}</div>}
      <div className="proof-pdf-body">
        <div className="proof-pdf-scroll" ref={container} tabIndex={0}
          aria-label={label('PDF 內容', 'PDF content')} data-drawing={active}
          onPointerDown={pointer} onPointerMove={pointer} onPointerUp={pointer}
          onPointerCancel={active ? reset : undefined}
          onKeyDown={e => {
            if (!active || !viewer || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter'].includes(e.key)) return
            e.preventDefault()
            const target = sheet(viewer, page)!
            const el = viewer.container
            const p = cursor ?? point(target, el.getBoundingClientRect().left + el.clientWidth / 2,
              el.getBoundingClientRect().top + el.clientHeight / 2)
            if (e.key === 'Enter') return pick(p)
            const step = e.shiftKey ? 0.05 : 0.01
            const x = unit(p.x + (e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0))
            const y = unit(p.y + (e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0))
            setCursor({ ...p, x, y })
          }}>
          <div className="pdfViewer" />
          {ready && mark && <Mark viewer={viewer} anchor={mark} />}
        </div>
        {!ready && <div className="proof-pdf-state" role="status">
          {failed ? <>{label('無法顯示 PDF', 'Unable to display PDF')}
            <button type="button" onClick={retry}>{label('重試', 'Retry')}</button>
          </> : label('正在載入 PDF…', 'Loading PDF…')}
        </div>}
      </div>
    </section>
  )
}
