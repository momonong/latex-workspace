// Exact source offsets, never a re-serialization of the TeX document.
import { diffArrays } from 'diff'

export type ParagraphRow = {
  before: string
  after: string
  line: number
  otherLine: number
  kind: 'same' | 'replace' | 'insert' | 'delete'
  reason: null | 'syntax' | 'ambiguous' | 'size'
  at: number
  end: number
  replacement: string
}

type Block = { text: string; line: number; at: number; end: number; protected: boolean; key?: string }
const maxBlocks = 4096
const maxLength = 16_384

// Keep headings and standalone control lines out of adjoining paragraphs even
// when the author didn't leave an empty line after them.
const control = /^[ \t]*(?:%|\\(?:begin|end|part|chapter|(?:sub){0,2}section|(?:sub)?paragraph|item|par|maketitle|label|input|include|bibliography|printbibliography|documentclass|usepackage|title|author|date|newcommand|renewcommand|def)\b)/
const textEnvironments = new Set(['document', 'abstract', 'quote', 'quotation', 'center', 'frontmatter', 'IEEEkeywords', 'keywords'])

function split(file: string) {
  const blocks: Block[] = []
  const stack: string[] = []
  const gaps: boolean[] = []
  let active: Block | undefined
  let depth = 0, math = '', opaque = 0, conditionals = 0, invalid = false
  let body = !/\\(?:documentclass\b|begin\s*\{document\})/.test(file)
  const safe = () => body && !invalid && !depth && !math && !opaque && !conditionals
  let at = 0, line = 1
  for (const raw of file.split('\n')) {
    const text = raw.replace(/\r$/, '')
    const separate = control.test(text)
    if (separate || !text.trim()) active = undefined
    if (text.trim()) {
      if (!active) {
        if (blocks.length === maxBlocks) {
          // Collapse the rest for display only. Do not emit an unbounded
          // number of tiny rows even for a file made entirely of comments.
          gaps.push(false)
          blocks.push({ at, end: file.length, line, text: '', protected: true })
          break
        }
        gaps.push(safe())
        active = { at, end: at, text: '', line, protected: !safe() || separate }
        blocks.push(active)
      }
      active.end = at + text.length
      // Track only boundaries. No nested or unknown TeX is considered prose.
      for (const token of text.matchAll(/\\(begin|end)\s*\{([^{}%\\]*)\}|\\[A-Za-z@]+|\\.|%|[{}]|\${1,2}/g)) {
        const [value, action, env] = token
        if (value === '%') break
        if (action) {
          active.protected = true
          if (action === 'begin') {
            stack.push(env)
            if (!textEnvironments.has(env)) opaque++
            if (env === 'document') body = true
          } else {
            if (stack.pop() !== env) invalid = true
            if (!textEnvironments.has(env)) opaque--
            if (env === 'document') body = false
          }
        } else if (value === '\\begin' || value === '\\end' || value === '\\catcode') invalid = true
        else if (body && value.startsWith('\\if')) conditionals++
        else if (value === '\\fi' && conditionals) conditionals--
        else if (value === '{' || value === '\\begingroup') depth++
        else if (value === '}' || value === '\\endgroup') { if (--depth < 0) invalid = true }
        else if (value[0] === '$') math = math === value ? '' : value
        else if (value === '\\(' || value === '\\[') math = value === '\\(' ? '\\)' : '\\]'
        else if (math === value) math = ''
      }
      if (!safe()) active.protected = true
      if (separate) active = undefined
    }
    at += raw.length + 1
    line++
  }
  gaps.push(safe())
  const counts = new Map<string, number>()
  for (const b of blocks) {
    b.text = file.slice(b.at, b.end).replace(/\r\n/g, '\n')
    b.key = b.text.trim().normalize('NFC')
    counts.set(b.key, (counts.get(b.key) ?? 0) + 1)
  }
  const count = (b?: Block) => b?.key ? counts.get(b.key) ?? 0 : 0
  return { blocks, count, gaps, lastLine: line - 1 }
}

// Allow unchanged, self-contained citations, references and inline math.
// Everything else with TeX semantics (including comments) needs manual review.
function protectedParts(b?: Block) {
  if (!b) return ''
  if (b.protected || !b.text.isWellFormed()) return null
  const parts: string[] = []
  const prose = b.text.replace(/\\(?:cite[tp]?|ref|eqref|pageref)\{[\w:.,+ /-]+\}|\$[^$%\n\\{}]+\$/g, token => {
    parts.push(token)
    return ''
  })
  if (/[\\{}$%&#_^~\[\]\p{C}]/u.test(prose.replace(/[\t\n]/g, ''))) return null
  return parts.join('\0')
}

export function compareParagraphs(target: string, source: string): ParagraphRow[] {
  const a = split(target), b = split(source)
  const left = a.blocks, right = b.blocks
  const rows: ParagraphRow[] = []
  const eol = target.includes('\r\n') ? '\r\n' : '\n'
  let i = 0, j = 0
  function append(nx: number, ny: number, limited = false) {
    const ambiguous = nx > 0 && ny > 0 && nx !== ny
    for (let n = 0; n < Math.max(nx, ny); n++) {
      const x = n < nx ? left[i] : undefined
      const y = n < ny ? right[j] : undefined
      const before = x?.text ?? '', after = y?.text ?? ''
      const kind = !x ? 'insert' : !y ? 'delete' : before === after ? 'same' : 'replace'
      const previous = left[i - 1], next = left[i + (x ? 1 : 0)]
      const row: ParagraphRow = {
        before, after, kind, reason: null,
        line: left[i]?.line ?? a.lastLine, otherLine: right[j]?.line ?? b.lastLine,
        at: x?.at ?? next?.at ?? target.length, end: x?.end ?? next?.at ?? target.length,
        replacement: after.replace(/\n/g, eol),
      }
      if (kind !== 'same') {
        const large = limited || Math.max(before.length, after.length) > maxLength
        const tokens = large ? null : protectedParts(x)
        if (large) row.reason = 'size'
        else if (tokens === null || tokens !== protectedParts(y) || (!x && !a.gaps[i]) || (!y && !b.gaps[j])) row.reason = 'syntax'
        else if (ambiguous || a.count(x) > 1 || b.count(y) > 1 || a.count(y) || b.count(x) ||
          (!x && (a.count(previous) > 1 || a.count(next) > 1))) row.reason = 'ambiguous'
        if (kind === 'insert') {
          if (next) {
            // Place an inserted paragraph before the next anchor without
            // replacing whitespace, comments, or any adjacent source bytes.
            const prefix = previous && !previous.protected && /^\r?\n$/.test(target.slice(previous.end, next.at)) ? eol : ''
            row.replacement = prefix + row.replacement + (next.protected ? eol : eol + eol)
          } else if (previous) {
            row.at = row.end = previous.end
            row.replacement = (previous.protected ? eol : eol + eol) + row.replacement
          }
        } else if (kind === 'delete') {
          // Consume only the inter-paragraph blank lines on one side.
          if (next && (!previous || !next.protected)) row.end = next.at
          else if (previous) row.at = previous.end
        }
      }
      rows.push(row)
      if (x) i++
      if (y) j++
    }
  }

  // A deterministic work bound matters because the server repeats this
  // comparison when the user confirms a particular row.
  const chunks = Math.max(left.length, right.length) <= maxBlocks &&
    diffArrays(left.map(p => p.text), right.map(p => p.text), { maxEditLength: 512 })
  if (!chunks) append(left.length, right.length, true)
  else {
    let removed = 0, added = 0
    for (const chunk of chunks) {
      if (chunk.removed) removed += chunk.count
      else if (chunk.added) added += chunk.count
      else {
        append(removed, added)
        removed = added = 0
        append(chunk.count, chunk.count)
      }
    }
    append(removed, added)
  }
  return rows
}
