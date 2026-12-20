// LaTeX Workspace · 2026-12-20 · Restore the author's PDF reading position.
import { preference, remember } from './author-view.ts'
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import { EventBus, LinkTarget, PDFLinkService, PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import 'pdfjs-dist/web/pdf_viewer.css'
import { FileText, FileWarning } from 'lucide-react'
import type { PdfPosition } from '@coltex/shared'
import { t } from '../lib/i18n.ts'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

const HIGHLIGHT_MS = 2500

/**
 * The parts of pdf.js's PDFPageView we rely on. `PDFViewer.getPageView` is
 * typed `any` upstream; naming the shape here surfaces API drift at typecheck.
 */
type PageView = {
  div: HTMLDivElement
  pdfPage?: { view: number[] }
  viewport: pdfjs.PageViewport
}

function pageViewOf(viewer: PDFViewer, pageNumber: number): PageView | undefined {
  return viewer.getPageView(pageNumber - 1) as PageView | undefined
}

export type PdfViewerHandle = {
  /** Scroll to and briefly highlight SyncTeX boxes. */
  showPositions: (positions: PdfPosition[]) => void
}

type Position = { page: number; fraction: number; build: string }

function readPosition(key?: string): Position | undefined {
  if (!key) return
  try {
    const pos: Position | null = JSON.parse(preference(key) ?? 'null')
    if (pos && Number.isSafeInteger(pos.page) && pos.page > 0 && Number.isFinite(pos.fraction) &&
        pos.fraction >= -1 && pos.fraction <= 1 && typeof pos.build === 'string') return pos
  } catch {
    // Invalid browser data: start at the first page.
  }
}

type Props = {
  positionKey?: string
  url?: string
  /** A compile is running: show progress over the current PDF. */
  compiling?: boolean
  /** Double-click on the PDF: page (1-based) and point in big points from the page's top-left. */
  onSyncToCode?: (pos: { page: number; h: number; v: number }) => void
}

export const PdfViewer = forwardRef<PdfViewerHandle, Props>(function PdfViewer({ url, compiling, onSyncToCode, positionKey }, ref) {
  const position = useRef<Position | undefined>(undefined)
  const build = useRef('')
  const container = useRef<HTMLDivElement>(null)
  const viewer = useRef<PDFViewer>(null)
  const links = useRef<PDFLinkService>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const loadingTask = useRef<pdfjs.PDFDocumentLoadingTask>(null)
  const onSync = useRef(onSyncToCode)
  onSync.current = onSyncToCode

  useEffect(() => {
    const eventBus = new EventBus()
    // Links in the PDF: hyperref's citations, \ref and the contents jump within it; web addresses open in a new tab.
    const linkService = new PDFLinkService({ eventBus, externalLinkTarget: LinkTarget.BLANK, externalLinkRel: 'noopener noreferrer nofollow' })
    const v = new PDFViewer({
      container: container.current!,
      viewer: container.current!.firstElementChild as HTMLDivElement,
      eventBus,
      linkService,
    })
    linkService.setViewer(v)
    links.current = linkService
    const scroller = container.current!
    position.current = readPosition(positionKey)
    viewer.current = v
    let ready = false
    let lastWidth = 0
    const fit = () => {
      const width = scroller.clientWidth
      if (!width || width === lastWidth || !ready) return
      lastWidth = width
      const saved = position.current
      v.currentScaleValue = 'page-width'
      if (saved) {
        // A new build can have fewer pages. Use the nearest available page as a reading aid.
        const page = pageViewOf(v, Math.min(saved.page, v.pagesCount))?.div
        if (page) scroller.scrollTop = page.offsetTop + page.offsetHeight * saved.fraction
      }
      v.update()
    }
    eventBus.on('pagesinit', () => {
      ready = true
      lastWidth = 0
      fit()
    })
    eventBus.on('pagesdestroy', () => { ready = false })
    eventBus.on('updateviewarea', ({ location }: { location: { pageNumber: number } }) => {
      if (!ready || !scroller.clientWidth || scroller.clientWidth !== lastWidth) return
      const page = pageViewOf(v, location.pageNumber)?.div
      if (page?.offsetHeight) {
        const fraction = (scroller.scrollTop - page.offsetTop) / page.offsetHeight
        position.current = { page: location.pageNumber, fraction, build: build.current }
      }
    })
    const persist = () => {
      if (positionKey && position.current) remember(positionKey, JSON.stringify(position.current))
    }
    window.addEventListener('pagehide', persist)
    const resizeObserver = new ResizeObserver(fit)
    resizeObserver.observe(container.current!)

    const onDoubleClick = (e: MouseEvent) => {
      const pageEl = (e.target as HTMLElement).closest<HTMLElement>('.page')
      const pageNumber = Number(pageEl?.dataset.pageNumber)
      if (!pageEl || !pageNumber) return
      const pageView = pageViewOf(v, pageNumber)
      if (!pageView?.pdfPage) return
      // Position inside the page's content box (the page has a border).
      const rect = pageEl.getBoundingClientRect()
      const x = e.clientX - rect.left - pageEl.clientLeft
      const y = e.clientY - rect.top - pageEl.clientTop
      const [pdfX, pdfY] = pageView.viewport.convertToPdfPoint(x, y) as number[]
      const pageHeight = pageView.pdfPage.view[3]!
      onSync.current?.({ page: pageNumber, h: pdfX!, v: pageHeight - pdfY! })
    }
    container.current!.addEventListener('dblclick', onDoubleClick)
    const el = container.current!
    return () => {
      persist()
      window.removeEventListener('pagehide', persist)
      resizeObserver.disconnect()
      el.removeEventListener('dblclick', onDoubleClick)
    }
  }, [positionKey])

  useEffect(() => {
    const v = viewer.current
    setFailed(null)
    if (!v || !url) return
    let cancelled = false
    const task = pdfjs.getDocument({
      url,
      // Needed for CJK and other non-embedded encodings; served by the Vite plugin / server.
      cMapUrl: '/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      wasmUrl: '/pdfjs/wasm/',
      iccUrl: '/pdfjs/iccs/',
    })
    task.promise.then(
      doc => {
        if (cancelled) return void task.destroy()
        const previous = loadingTask.current
        loadingTask.current = task
        build.current = doc.fingerprints[0] ?? ''
        v.setDocument(doc)
        links.current?.setDocument(doc, null)
        void previous?.destroy()
      },
      // Not a PDF pdf.js can read (a broken or misnamed file): say so instead of a blank pane.
      err => {
        if (cancelled) return
        console.error('Failed to load PDF', err)
        setFailed((err as Error).message || String(err))
      },
    )
    return () => {
      cancelled = true
    }
  }, [url])

  useImperativeHandle(ref, () => ({
    showPositions(positions) {
      const v = viewer.current
      const scroller = container.current
      if (!v || !scroller || positions.length === 0) return
      let first: { top: number; pageEl: HTMLElement } | undefined
      for (const p of positions) {
        const pageView = pageViewOf(v, p.page)
        if (!pageView?.pdfPage) continue
        const pageHeight = pageView.pdfPage.view[3]!
        // SyncTeX boxes extend `height` above the baseline at v; PDF space has its origin bottom-left.
        const [x1, y1] = pageView.viewport.convertToViewportPoint(p.h, pageHeight - p.v + p.height) as number[]
        const [x2, y2] = pageView.viewport.convertToViewportPoint(p.h + p.width, pageHeight - p.v) as number[]
        const box = document.createElement('div')
        box.className = 'coltex-synctex-highlight'
        Object.assign(box.style, {
          left: `${Math.min(x1!, x2!)}px`,
          top: `${Math.min(y1!, y2!)}px`,
          width: `${Math.abs(x2! - x1!)}px`,
          height: `${Math.abs(y2! - y1!)}px`,
        })
        pageView.div.appendChild(box)
        setTimeout(() => box.remove(), HIGHLIGHT_MS)
        first ??= { top: Math.min(y1!, y2!), pageEl: pageView.div }
      }
      if (first) {
        scroller.scrollTo({ top: first.pageEl.offsetTop + first.top - scroller.clientHeight / 3, behavior: 'smooth' })
      }
    },
  }))

  return (
    <>
      <div ref={container} className="absolute inset-0 overflow-auto bg-muted">
        <div className="pdfViewer" />
        {url && failed && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-muted p-6 text-center text-sm text-muted-foreground">
            <span className="rounded-2xl bg-card p-4 shadow-sm">
              <FileWarning className="size-8 text-amber-600 dark:text-amber-400" />
            </span>
            {`Can't display this PDF: ${failed}`}
          </div>
        )}
        {!url && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
            <span className="rounded-2xl bg-card p-4 shadow-sm">
              <FileText className="size-8 text-primary/60" />
            </span>
            {compiling ? t('Compiling…') : t('Compile to see the PDF')}
            {!compiling && <span className="text-xs">{t('Press ⌘S or ⌘↵ in the editor')}</span>}
          </div>
        )}
      </div>
      {compiling && (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-primary/15">
          <div className="h-full w-1/3 animate-[coltex-progress_1.1s_ease-in-out_infinite] rounded-full bg-primary" />
        </div>
      )}
    </>
  )
})
