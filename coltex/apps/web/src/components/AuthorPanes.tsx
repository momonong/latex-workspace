// LaTeX Workspace · 2026-12-20 · Keep both documents mounted during layout changes.
import { useState, type ReactNode } from 'react'
import { t } from '../lib/i18n.ts'
import { preference, remember, type PdfLayout } from './author-view.ts'

export function AuthorPanes({ layout, storageKey, editor, preview }: {
  layout: PdfLayout
  storageKey: string
  editor: ReactNode
  preview: ReactNode
}) {
  const [ratio, setRatio] = useState(() => {
    const saved = Number(preference(storageKey))
    return saved >= 20 && saved <= 80 ? saved : 50
  })
  const resize = (target: HTMLElement, requested: number) => {
    const minimum = Math.max(20, 28000 / target.parentElement!.clientWidth)
    const percent = Math.round(Math.min(100 - minimum, Math.max(minimum, requested)) * 100) / 100
    setRatio(percent)
    remember(storageKey, String(percent))
  }

  return (
    <div
      className="author-panes grid min-h-0 flex-1"
      style={{ gridTemplateColumns: layout === 'split' ? `clamp(280px, ${ratio}%, 100% - 281px) 1px 1fr` : '1fr' }}
    >
      <div className="min-h-0 min-w-0" hidden={layout === 'pdf'}>{editor}</div>
      {layout === 'split' && (
        <div
          role="separator"
          tabIndex={0}
          aria-label={t('Editor & PDF')}
          aria-orientation="vertical"
          aria-valuemin={20}
          aria-valuemax={80}
          aria-valuenow={Math.round(ratio)}
          className="author-divider"
          onDoubleClick={e => resize(e.currentTarget, 50)}
          onPointerDown={e => {
            if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={e => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
            const box = e.currentTarget.parentElement!.getBoundingClientRect()
            resize(e.currentTarget, 100 * (e.clientX - box.left) / box.width)
          }}
          onKeyDown={e => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
            e.preventDefault()
            resize(e.currentTarget, ratio + (e.key === 'ArrowLeft' ? -2 : 2))
          }}
        />
      )}
      <div className="min-h-0 min-w-0" hidden={layout === 'editor'}>{preview}</div>
    </div>
  )
}
