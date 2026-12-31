import { OUTPUT, type CompileResult, type Diagnostic } from '@coltex/shared'
import { BadRequestError } from '../errors.ts'
import { isSource, MAX_SOURCE_BYTES, projectPath, sourceText, visiblePath } from './document-source.ts'
import type { AgentTool } from './types.ts'

type Context = Pick<Parameters<AgentTool['run']>[0], 'deps' | 'project'>
type Source = { path: string; text: string }

async function* sources(ctx: Context, include: (path: string) => boolean): AsyncGenerator<Source> {
  const { collab, store } = ctx.deps
  const id = ctx.project.id
  await collab.flushProject(id)
  const { files } = await store.listTree(id)
  const selected = files.filter(f => !f.binary && isSource(f.path) && include(f.path))
  let budget = 12 * 1024 * 1024
  if (selected.length > 256) throw new BadRequestError('Scan limited to 256 sources. Narrow the scope')
  for (const { path, size } of selected) {
    if (size > Math.min(budget, MAX_SOURCE_BYTES)) throw new BadRequestError('Scan limited to 12 MiB and 5 MiB per source')
    const bytes = await store.readFile(id, path)
    budget -= bytes.length
    if (budget < 0) throw new BadRequestError('Scan exceeds 12 MiB')
    yield { path, text: sourceText(bytes) }
  }
}

export async function search(ctx: Context, query: string, within?: string) {
  const prefix = within && projectPath(within)
  const matches = []
  let scanned = 0
  for await (const { path, text } of sources(ctx, p => !prefix || p === prefix || p.startsWith(prefix + '/'))) {
    scanned++
    let line = 1
    let offset = 0
    while (offset < text.length) {
      const found = text.indexOf(query, offset)
      if (found < 0) break
      if (matches.length === 80) return { matches, scanned, truncated: true }
      for (; offset < found; offset++) if (text[offset] === '\n') line++
      matches.push({ path, line, offset: found, snippet: text.slice(Math.max(0, found - 80), found + query.length + 80).toWellFormed() })
      offset = found + query.length
    }
  }
  return { matches, scanned, truncated: false }
}

type Location = { path: string; offset: number }
const maxKeys = 20_000

/** A bounded source check, independent of the user's reference manager and of the compiler. */
export async function checkBibliography(ctx: Context) {
  const entries = new Map<string, Location>()
  const citations = new Map<string, Location>()
  const duplicates = []
  let scanned = 0
  let duplicateCount = 0
  for await (const { path, text } of sources(ctx, p => /\.(tex|ltx|bib)$/i.test(p))) {
    scanned++
    if (/\.bib$/i.test(path)) {
      // Like references/doi.ts:bibKeys, retaining occurrences and accepting (...) entries as well.
      for (const m of text.matchAll(/^[ \t]*@(?!comment\b|string\b|preamble\b)\w+\s*[{(]\s*([^,\s{}()]{1,200})\s*,/gim)) {
        const key = m[1]!
        const first = entries.get(key)
        const location = { path, offset: m.index }
        if (first) {
          duplicateCount++
          if (duplicates.length < 30) duplicates.push({ key, first, duplicate: location })
        } else entries.set(key, location)
        if (entries.size > maxKeys) throw new BadRequestError('Too many bibliography keys')
      }
    } else {
      // Consume escaped percent signs and line breaks (\\) before matching TeX comments.
      for (const m of text.matchAll(/\\\\|\\%|%[^\r\n]*|\\(?:cite[pt]?|parencite|textcite|autocite|nocite|footcite)\*?\s*(?:\[[^\]]{0,500}\]\s*){0,2}\{([^{}\\%]{1,2048})\}/gi)) {
        if (!m[1]) continue
        for (const part of m[1].split(',')) {
          const key = part.trim()
          if (key && key !== '*' && !citations.has(key)) citations.set(key, { path, offset: m.index })
          if (citations.size > maxKeys) throw new BadRequestError('Too many citation keys')
        }
      }
    }
  }
  const missing = [...citations].filter(([key]) => !entries.has(key))
  return {
    scanned, unique_entries: entries.size, unique_citations: citations.size,
    duplicate_count: duplicateCount, duplicates, missing_count: missing.length,
    missing: missing.slice(0, 30).map(([key, source]) => ({ key, ...source })),
    scope: 'All visible .tex/.ltx and .bib files, up to 30 examples each. Literal cite commands and line-start BibTeX entries only. Includes unused files. Compile to verify.',
  }
}

// Never include worker output, raw TeX messages, arbitrary log paths or interpolated hints.
function issue(d: Diagnostic): string {
  if (d.ruleId && /^hint_[a-z0-9_]{1,80}$/.test(d.ruleId)) return d.ruleId.slice(5).replaceAll('_', ' ')
  const msg = d.message.slice(0, 500)
  if (/undefined control sequence/i.test(msg)) return 'undefined control sequence'
  if (/overfull/i.test(msg)) return 'overfull box'
  if (/underfull/i.test(msg)) return 'underfull box'
  if (/citation.*undefined|undefined citations|database entry/i.test(msg)) return 'missing citation'
  if (/undefined references|reference.*undefined/i.test(msg)) return 'missing reference'
  if (/not found|cannot find/i.test(msg)) return 'file or resource not found'
  if (/duplicate|repeated entry/i.test(msg)) return 'duplicate entry'
  if (/runaway argument/i.test(msg)) return 'runaway argument'
  if (/emergency stop/i.test(msg)) return 'emergency stop'
  return d.source === 'bib' ? 'bibliography diagnostic' : 'LaTeX diagnostic'
}

export function compileReport(result: CompileResult, files: Set<string>) {
  const { buildId, status, durationMs, diagnostics, outputFiles } = result
  const ordered = [...diagnostics].sort((a, b) => Number(b.level === 'error') - Number(a.level === 'error'))
  return {
    build_id: buildId, status, duration_ms: durationMs, has_pdf: outputFiles.includes(OUTPUT.pdf),
    errors: diagnostics.filter(d => d.level === 'error').length, total: diagnostics.length,
    diagnostics: ordered.slice(0, 80).map(d => ({
      source: d.source, level: d.level, issue: issue(d),
      file: d.file && visiblePath(d.file) && files.has(d.file) ? d.file : undefined,
      line: d.line && Number.isSafeInteger(d.line) && d.line > 0 ? d.line : undefined,
    })),
  }
}
