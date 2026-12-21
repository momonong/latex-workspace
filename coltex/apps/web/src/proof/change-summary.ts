// LaTeX Workspace · 2026-12-21 · Only visible prose and discussion fields enter the clipboard.
import { diffArrays } from 'diff'
import type { ProofBlock, ProofNote, ProofView } from '@coltex/shared'

export const scopes = {
  visit: ['我這次的審閱', 'My review this visit'],
  mine: ['我在此版的審閱', 'My review of this edition'],
  all: ['此版全部討論', 'All discussions in this edition'],
  editions: ['與上一版比較', 'Compare with previous edition'],
}
export type Scope = keyof typeof scopes
type ReviewScope = Exclude<Scope, 'editions'>
export type Summary = { text: string } | { issue: 'empty' | 'large' | 'unsupported' | 'unavailable' }

// The API appends events to each note. Counts avoid relying on the browser's clock.
export function baseline(notes: ProofNote[]) {
  return new Map(notes.map(n => [n.id, n.events.length]))
}
type Baseline = ReturnType<typeof baseline>
export function initialScope(notes: ProofNote[], start: Baseline, actor?: string): ReviewScope {
  if (!actor) return 'all'
  let scope: ReviewScope = 'all'
  for (const n of notes) {
    const offset = start.get(n.id) ?? 0
    if (n.events.some((e, i) => i >= offset && e.actor === actor)) return 'visit'
    if (n.events.some(e => e.actor === actor)) scope = 'mine'
  }
  return scope
}

const maxOutput = 120_000
// Quote untrusted fields on one line, so a pasted comment cannot create new status lines.
// Mask recognizable links/credentials as a precaution. Free text still needs human review.
function quote(value: string, zh: boolean) {
  const mask = zh ? '[已隱藏]' : '[redacted]'
  const clean = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu, '')
    .replace(/[\t\r\n\u2028\u2029]+/gu, ' ')
  if (/(?:password|passphrase|secret|token|api[ _-]?key|密碼|權杖|金鑰)["']?\s*[:=：]|\bbearer\s+|-----BEGIN [A-Z0-9 ]{0,48}PRIVATE KEY/i.test(clean)) return mask
  return JSON.stringify(clean.replace(/\S+/gu, word =>
    /@|[a-z]{2,12}:\/\/|www\.|mailto:|#\/|\/(?:api|invite|guest|review)\/|\b[a-z0-9-]{1,63}\.[a-z]{2,24}\b|[a-z0-9_-]{30,}/i.test(word) ? mask : word))
}

const status = {
  open: ['未處理', 'Open'], check: ['待人工確認', 'Needs manual review'], applying: ['套用中', 'Applying'],
  accepted: ['已套用至草稿', 'Applied to draft'], rejected: ['已拒絕', 'Rejected'],
  withdrawn: ['已撤回', 'Withdrawn'], resolved: ['已解決', 'Resolved'],
}
const actions = new Map([
  ['suggest', ['說明', 'Reason']], ['comment', ['留言', 'Comment']], ['reply', ['回覆', 'Reply']],
  ['resolve', ['解決', 'Resolved']], ['reopen', ['重開', 'Reopened']], ['withdraw', ['撤回', 'Withdrew']],
  ['reject', ['拒絕', 'Rejected']], ['accept', ['接受', 'Accepted']], ['acknowledge', ['人工處理', 'Handled manually']],
  ['conflict', ['位置有變動', 'Passage changed']], ['interrupted', ['套用中斷', 'Interrupted']],
])

export function reviewSummary(view: ProofView, scope: ReviewScope, start: Baseline, actor: string | undefined, zh: boolean): Summary {
  if (!view.edition || view.role === 'viewer' || (scope !== 'all' && !actor)) return { issue: 'unavailable' }
  const lang = zh ? 0 : 1
  const items: string[] = []
  const mine = scope !== 'all'
  let size = 0
  for (const n of view.notes) {
    const offset = scope === 'visit' ? start.get(n.id) ?? 0 : 0
    if (mine && !n.events.some((e,i) => i >= offset && e.actor === actor)) continue
    const state = n.state === 'resolved' && n.replacement
      ? (zh ? '已人工處理' : 'Handled manually') : status[n.state][lang]
    const place = n.target.kind === 'prose' ? (zh ? '文章' : 'Article')
      : (zh ? 'PDF 第 ' + n.target.page + ' 頁' : 'PDF p. ' + n.target.page)
    const lines = [(items.length + 1) + '. ' + place + ' · ' + state]
    if (n.target.quote) lines.push((zh ? '原文 ' : 'Original ') + quote(n.target.quote, zh))
    if (n.target.kind === 'region') lines.push(zh ? '框選區域' : 'Selected area')
    if (n.replacement) {
      const context = mine && (offset > 0 || n.events[0]?.actor !== actor)
      const label = context ? (zh ? '原提案 ' : 'Prior proposal ') : (zh ? '建議改為 ' : 'Proposed ')
      lines.push(label + quote(n.replacement, zh))
    }
    size += lines.reduce((sum, line) => sum + line.length + 1, 1)
    if (size > maxOutput) return { issue: 'large' }
    for (let i = offset; i < n.events.length; i++) {
      const e = n.events[i]
      if (mine && e.actor !== actor) continue
      const action = actions.get(e.action)?.[lang]
      if (!action || (!e.message && (!mine || i === 0))) continue
      const line = action + (e.message ? ' ' + quote(e.message, zh) : '')
      size += line.length + 1
      if (size > maxOutput) return { issue: 'large' }
      lines.push(line)
    }
    items.push(lines.join('\n'))
  }
  if (!items.length) return { issue: 'empty' }
  const edition = zh ? '第 ' + view.edition.number + ' 版' : 'Edition ' + view.edition.number
  return { text: edition + ' · ' + scopes[scope][lang] + ' (' + items.length + ')\n\n' + items.join('\n\n') }
}

function author(view: ProofView) {
  return view.role === 'owner' || view.role === 'editor'
}
export function previousEdition(view: ProofView) {
  if (author(view) && view.edition) return view.editions.find(e => e.number === view.edition!.number - 1)
}

function paragraphs(blocks: ProofBlock[]) {
  if (blocks.length > 5000) return
  const result: string[] = []
  let budget = 500_000
  for (const block of blocks) {
    const words: string[] = []
    let hasProse = false
    for (const part of block.parts) {
      budget -= (part.symbol ? 5 : part.text.length) + 1
      if (budget < 0) return
      // As in Article, don't read the source behind a symbol.
      if (!part.symbol && part.text.trim()) hasProse = true
      words.push(part.symbol ? ' […] ' : part.text)
    }
    if (hasProse) result.push(words.join('').replace(/\s+/gu, ' ').trim())
  }
  return result
}

export function editionSummary(view: ProofView, old: ProofView, zh: boolean): Summary {
  const previous = previousEdition(view)
  if (!previous || !author(old) || !old.edition || old.edition.id !== previous.id || old.edition.number !== previous.number) {
    return { issue: 'unavailable' }
  }
  const before = paragraphs(old.blocks)
  const after = paragraphs(view.blocks)
  if (!before || !after) return { issue: 'large' }
  if (!before.length || !after.length) return { issue: 'unsupported' }
  const changes = diffArrays(before, after, { timeout: 80, maxEditLength: 300 })
  if (!changes) return { issue: 'large' }
  const lines: string[] = []
  let size = 0
  for (const part of changes) {
    if (!part.added && !part.removed) continue
    const label = part.added ? (zh ? '新版 ' : 'After ') : (zh ? '舊版 ' : 'Before ')
    for (const paragraph of part.value) {
      const line = label + quote(paragraph, zh)
      size += line.length + 1
      if (size > maxOutput) return { issue: 'large' }
      lines.push(line)
    }
  }
  if (!lines.length) return { issue: 'empty' }
  const title = zh ? '送審文章文字差異' : 'Review editions · Article text changes'
  return { text: title + ' (' + previous.number + ' → ' + view.edition!.number + ')\n\n' + lines.join('\n') }
}
