// LaTeX Workspace · 2026-12-31 · Local selection checks. Never serialize a snapshot.
import { syntaxTree } from '@codemirror/language'
import type { EditorView } from '@codemirror/view'

export const instructionLimit = 4000
export const excerptLimit = 12000

export function capture(view: EditorView | null, docId?: string) {
  if (!view || !docId) return
  const { doc, selection } = view.state
  const { from, to } = selection.main
  if (selection.main.empty || selection.ranges.length !== 1 || to - from > excerptLimit || to - from === doc.length) return
  return { view, docId, doc, selection, text: doc.sliceString(from, to) }
}

type Snapshot = NonNullable<ReturnType<typeof capture>>

export function matches(source: Snapshot, view: EditorView | null, docId?: string) {
  if (!view || view !== source.view || source.docId !== docId || view.state.readOnly) return false
  const { from, to } = source.selection.main
  return view.state.doc === source.doc && view.state.selection.eq(source.selection) &&
    view.state.sliceDoc(from, to) === source.text
}

// Fail closed on unknown syntax, macro arguments, math, references, comments or multiple lines.
// The editor and its visual mode share the same Lezer syntax tree and source positions.
const proseParents = new Set(['LaTeX', 'Text', 'Content', 'KnownEnvironment', 'DocumentEnvironment',
  'Book', 'Part', 'Chapter', 'Section', 'SubSection', 'SubSubSection', 'Paragraph', 'SubParagraph'])
const markup = /[\\{}[\]$&~#%_^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

export function canReplace(source: Snapshot, view: EditorView | null, docId: string | undefined, result: string) {
  if (!view || !matches(source, view, docId) || !result.trim() || result === source.text ||
      markup.test(source.text) || markup.test(result)) return false
  const { from, to } = source.selection.main
  const node = syntaxTree(view.state).resolveInner(from, 1)
  if (node.name !== 'Normal' || node.to < to) return false
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (!proseParents.has(parent.name)) return false
  }
  return true
}

// Catch pasted complete LaTeX documents too. This is a guardrail, not a sensitive-data classifier.
export function wholeDocument(view: EditorView | null, instruction: string, text: string) {
  const combined = instruction + '\n' + text
  if (/\\begin\s*\{document\}[\s\S]*\\end\s*\{document\}/.test(combined)) return true
  if (!view || view.state.doc.length > instructionLimit + excerptLimit) return false
  const current = view.state.doc.toString().trim()
  return !!current && (text.trim() === current || instruction.trim() === current ||
    (current.length >= 24 && combined.includes(current)))
}
