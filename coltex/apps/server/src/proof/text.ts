// LaTeX Workspace · 2026-12-20. A one-way prose projection, never a TeX serializer.
import type { ProofBlock, ProofPart } from '@coltex/shared'
import path from 'node:path'

type Source = { doc: string; text: string }
export type Segment = Source & { start: number; path: string }
export type Change = Segment & { from: number; to: number; quote: string }

const pair = (s: string, at: number, open: string, close: string) => {
  let depth = 1
  for (let i = at + 1; i < s.length; i++) {
    if (s[i] === '\\') i++
    else if (s[i] === '%') {
      i = s.indexOf('\n',i)
      if (i < 0) return s.length
    } else if (s[i] === open) depth++
    else if (s[i] === close && --depth === 0) return i + 1
  }
  return s.length
}
function until(s: string, start: number, end: string) {
  const last = s.indexOf(end, start)
  return last < 0 ? s.length : last + end.length
}
const section = new Set(['chapter', 'section', 'subsection', 'subsubsection', 'paragraph'])
const containers = new Set(['document','abstract','itemize','enumerate','description','quote','quotation','center','frontmatter','IEEEkeywords','keywords'])
const breakToken = /[\\{}$%&#_^~\[\]\r\n]/g
export function projectText(main: string, files: Map<string, Source>) {
  const segments: Segment[] = []
  const blocks: ProofBlock[] = []
  const visited = new Set<string>()
  let parts: ProofPart[] = []
  function flush() {
    if (parts.some(p => p.text.trim() || p.symbol)) blocks.push({kind:'p', parts})
    parts = []
  }
  function scan(file: string) {
    if (visited.has(file) || visited.size >= 120) return
    visited.add(file)
    const source = files.get(file)
    if (!source) return
    const {text:s, doc} = source
    let i = 0
    if (file === main) {
      const start = /^[ \t]*\\begin\s*\{document\}/m.exec(s) ?? /\\begin\{document\}/.exec(s)
      if (!start) return
      const title = /^[ \t]*\\title\s*(?:\[[^\]\n]*\])?\{([^%\\{}]{1,500})\}/m.exec(s.slice(0,start.index))
      if (title) blocks.push({kind:'title', parts:[{text:title[1]}]})
      i = start.index + start[0].length
    }
    while (i < s.length) {
      const char = s[i]
      if (char === '%') { i = until(s,i,'\n'); continue }
      if (char === '\n' || char === '\r') {
        if (char === '\r' && s[i+1] === '\n') i++
        i++
        if (/^[ \t]*(?:\r?\n|$)/.test(s.slice(i,i+512))) flush()
        else if (parts.length) parts.push({text:' '})
        continue
      }
      if (char === '$' || s.startsWith('\\(',i) || s.startsWith('\\[',i)) {
        const token = char === '$' ? (s[i+1] === '$' ? '$$' : '$') : s.slice(i,i+2)
        const end = token === '\\(' ? '\\)' : token === '\\[' ? '\\]' : token
        i = until(s,i+token.length,end)
        parts.push({text:'',symbol:'math'})
        continue
      }
      if (char === '{' || char === '[') {
        i = pair(s,i,char,char === '{' ? '}' : ']')
        parts.push({text:'',symbol:'object'})
        continue
      }
      if (char === '\\') {
        const cmd = /^\\([a-zA-Z@]+|.)\*?/.exec(s.slice(i,i+128))
        if (!cmd) { i++; continue }
        const name = cmd[1]
        i += cmd[0].length
        if (name === 'verb') { if (i<s.length) i = until(s,i+1,s[i]); continue }
        if (name.startsWith('if')) { i = until(s,i,'\\fi'); continue }
        if (/^(def|gdef|edef|xdef|let|catcode|directlua)$/.test(name)) { i = until(s,i,'\n'); continue }
        const args: string[] = []
        while (true) {
          let at = i
          while (s[at] === ' ' || s[at] === '\t') at++
          const open = s[at]
          if (open !== '{' && open !== '[') break
          i = pair(s,at,open,open === '{' ? '}' : ']')
          if (open === '{') args.push(s.slice(at+1,i-1))
          if (name === 'begin' || name === 'end') break
        }
        const arg = args[0] ?? ''
        if (name === 'end' && arg === 'document') break
        if (name === 'begin' || name === 'end') {
          flush()
          if (name === 'end') continue
          if (arg === 'abstract') blocks.push({kind:'abstract',parts:[]})
          if (containers.has(arg)) continue
          i = until(s,i,'\\end{'+arg+'}')
          if (/^(equation|align|math|displaymath|gather|multline|figure|table)\*?$/.test(arg)) {
            parts.push({text:'',symbol:arg.startsWith('figure') ? 'figure' : arg.startsWith('table') ? 'table' : 'math'})
            flush()
          }
          continue
        }
        if (name === 'input' || name === 'include') {
          flush()
          if (/^[\p{L}\p{N}_. /-]+$/u.test(arg)) {
            const child = arg.endsWith('.tex') ? arg : arg+'.tex'
            scan(files.has(child) ? child : path.posix.join(path.posix.dirname(file),child))
          }
          continue
        }
        if (section.has(name)) {
          flush()
          if (arg && !/[\\{}%]/.test(arg)) blocks.push({kind:name.startsWith('sub')?'subsection':'section',parts:[{text:arg}]})
          continue
        }
        if (['item','par','newline','\\','clearpage','newpage'].includes(name)) { flush(); continue }
        if (['label','maketitle','bibliography','bibliographystyle','printbibliography','centering','noindent','newcommand','renewcommand','vspace','hspace'].includes(name)) continue
        if (['emph','textit','textbf','texttt','underline'].includes(name) && arg && !/[\\{}%]/.test(arg)) parts.push({text:arg})
        else if ('&%$#_{}'.includes(name)) parts.push({text:name})
        else parts.push({text:'',symbol:/cite|ref/i.test(name)?'reference':'object'})
        continue
      }
      if ('}&#_^~]'.includes(char)) { parts.push({text:char === '~' ? ' ' : char}); i++; continue }
      breakToken.lastIndex = i
      const end = breakToken.exec(s)?.index ?? s.length
      const text = s.slice(i,end)
      if (text.trim()) {
        const segment = segments.push({doc,path:file,start:i,text})-1
        parts.push({text,segment})
      } else if (parts.length) parts.push({text:' '})
      i = end
    }
    flush()
  }
  scan(main)
  return {blocks,segments}
}

export function propose(segments: Segment[], index: number, from: number, to: number, quote: string): Change | null {
  const segment = segments[index]
  if (!segment || !quote.trim() || from < 0 || to > segment.text.length || to <= from ||
      segment.text.slice(from,to) !== quote) return null
  const units = new Intl.Segmenter(undefined, {granularity:'grapheme'}).segment(segment.text)
  if (units.containing(from)?.index !== from || (to < segment.text.length && units.containing(to)?.index !== to)) return null
  return {...segment,from,to,quote}
}

export function matchChange(change: Change, replacement: string, current: string, runs: Segment[]) {
  // Deliberately require the complete surrounding prose run, even after a rename.
  const candidates = runs.filter(s => s.doc === change.doc && s.text === change.text)
  if (candidates.length !== 1 || !replacement.isWellFormed() || replacement === change.quote ||
      /[\\{}$%&#_^~\[\]\p{C}]/u.test(replacement) || !replacement.trim()) return null
  const at = candidates[0].start + change.from
  const end = at + change.quote.length
  if (current.slice(at,end) !== change.quote) return null
  return {at,end,next: current.slice(0,at) + replacement + current.slice(end)}
}
