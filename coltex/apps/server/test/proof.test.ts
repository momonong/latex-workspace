// LaTeX Workspace · 2026-12-20
import test from 'node:test'
import assert from 'node:assert/strict'
import { projectText, propose, matchChange } from '../src/proof/text.ts'

const manuscript = String.raw`\documentclass{article}
\newcommand{\measure}[1]{\textit{#1}}
\title{Sample paper}
\begin{document}
% Hidden notes
\section{Results}
Our baseline shows a stable response.

The \measure{index} is $x^2$.\label{a}
See \ref{a} and \cite{key}.
\begin{equation}x=1\end{equation}
\input{parts/data}
\end{document}`
const parse = (text: string) => projectText('main.tex', new Map([
  ['main.tex', { doc: 'one', text }], ['parts/data.tex', { doc: 'two', text: '測試 Data.' }],
]))
test('projection hides private notes, keeps input order and excludes syntax', () => {
  const out = parse(manuscript)
  const plain = out.segments.map(s => s.text).join('')
  assert.match(plain, /baseline/)
  assert.match(plain, /測試 Data/)
  assert.doesNotMatch(plain, /\\|Hidden|measure|index|x\\?=1|key/)
  assert.equal(out.segments.at(-1)?.doc,'two')
  assert.doesNotMatch(JSON.stringify(out.blocks),/Hidden|newcommand|label\{a\}/)
})
test('a safe patch changes exactly its selected bytes, never a second occurrence', () => {
  const out = parse(manuscript)
  const i = out.segments.findIndex(s => s.text.includes('stable'))
  const at = out.segments[i].text.indexOf('stable')
  const change = propose(out.segments, i, at, at + 6, 'stable')
  assert.ok(change)
  const match = (text:string, replacement = 'reliable') =>
    matchChange(change, replacement, text, parse(text).segments)
  assert.equal(match(manuscript)?.next, manuscript.replace('stable','reliable'))
  assert.equal(match(manuscript.replace('stable','strong')), null)
  assert.equal(match(manuscript.replace('Our baseline','Our original baseline')), null)
  assert.equal(match(manuscript.replace('Our baseline shows a stable response.', '$&\n$&')), null)
  assert.equal(match(manuscript,'\\metric{}'), null)
  assert.equal(match(manuscript,'safe%'), null)
  assert.equal(match(manuscript.replace('Our baseline shows a stable response.', '\\textit{$&}')), null)
  assert.equal(match(manuscript.replace('stable', 'statistically and practically significant')), null)
  assert.equal(propose(out.segments,i,at,at+6,'wrong'), null)
})
test('unmatched math and literal environments never become writable prose', () => {
  for(const construct of ['$unsafe','\\[unsafe','\\begin{verbatim}unsafe\\end{verbatim}', '\\verb|unsafe|', '\\custom{unsafe}', '\\begin{comment}unsafe\\end{comment}', '\\iffalse unsafe\\fi']) {
    assert.doesNotMatch(parse(manuscript.replace('Our baseline',construct)).segments.map(s=>s.text).join(''),/unsafe/)
  }
})
test('UTF-16 offsets cannot split a whole grapheme', () => {
  const s = parse(manuscript.replace('stable', 'e\u0301🙂')).segments
  const i = s.findIndex(x=>x.text.includes('🙂')), at=s[i].text.indexOf('🙂')
  assert.equal(propose(s,i,at,at+1,'\ud83d'),null)
  assert.equal(propose(s,i,at-2,at-1,'e'),null)
})
