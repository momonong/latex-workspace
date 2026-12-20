// LaTeX Workspace · 2026-12-20 · Local author workspace preferences.
import { useEffect, useState, type KeyboardEvent } from 'react'

export type PdfLayout = 'split' | 'editor' | 'pdf'

// Only identifiers, presentation preferences and offsets belong here, never manuscript text.
export function preference(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null // Storage is unavailable in some privacy modes.
  }
}

export function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Continue with the live workspace state if storage is unavailable.
  }
}

export function useAuthorView(userId: string, projectId: string, narrow: boolean) {
  const account = `latex:author:${userId}`
  const project = `${account}:${projectId}`
  const [visualMode, setVisual] = useState(() => preference(`${account}:mode`) !== 'code')
  const [desktop, setDesktop] = useState<PdfLayout>(() => {
    const layout = preference(`${account}:layout`)
    return layout === 'split' || layout === 'pdf' ? layout : 'editor'
  })
  // A phone can switch panes without replacing the preferred desktop split.
  const [phone, setPhone] = useState<PdfLayout>(() => preference(`${account}:phone`) === 'pdf' ? 'pdf' : 'editor')
  const [override, setOverride] = useState<PdfLayout>()
  useEffect(() => setOverride(undefined), [narrow])

  return {
    project,
    visualMode,
    changeVisualMode(visual: boolean) {
      setVisual(visual)
      remember(`${account}:mode`, visual ? 'visual' : 'code')
    },
    layoutPref: override ?? (narrow ? phone : desktop),
    reveal: setOverride,
    changeLayout(layout: PdfLayout) {
      setOverride(undefined)
      if (narrow) setPhone(layout)
      else setDesktop(layout)
      remember(`${account}:${narrow ? 'phone' : 'layout'}`, layout)
    },
  }
}

/** Each radio group is one Tab stop. Arrow keys select another visible view. */
export function switchWithArrows(e: KeyboardEvent<HTMLDivElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
  const options = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=radio]'))
  const index = options.findIndex(button => button === e.target)
  if (index === -1) return
  e.preventDefault()
  const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1
  const next = options[(index + step + options.length) % options.length]!
  next.focus()
  next.click()
}
