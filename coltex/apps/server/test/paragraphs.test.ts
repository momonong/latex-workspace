import assert from 'node:assert/strict'
import test from 'node:test'
import { compareParagraphs, type ParagraphRow } from '../src/projects/paragraphs.ts'

function adopt(target: string, row: ParagraphRow) {
  assert.equal(row.reason, null)
  assert.notEqual(row.kind, 'same')
  return target.slice(0, row.at) + row.replacement + target.slice(row.end)
}

const changes = (a: string, b: string) => compareParagraphs(a, b).filter(r => r.kind !== 'same')

test('independent drafts line up on target paragraphs without reformatting surrounding TeX', () => {
  const a = '\\begin{document}\r\n\\section{示例}\r\n第一段 🌳。\r\n\r\nOriginal\r\nprose.\r\n\r\nFinal.\r\n\\end{document}\r\n'
  const b = a.replace('Original', 'Revised').replace('Final.', 'Last.').replace(/\r\n/g, '\n')
  const c = a.replace('第一段', '引言。\r\n\r\n第一段')
  assert.deepEqual(compareParagraphs(a, b).map(r => r.before),
    compareParagraphs(a, c).filter(r => r.kind !== 'insert').map(r => r.before))
  const diff = changes(a, b)
  assert.deepEqual(diff.map(r => [r.kind, r.line, r.otherLine]), [['replace', 5, 5], ['replace', 8, 8]])
  assert.equal(adopt(a, diff[0]), a.replace('Original', 'Revised'))
  assert.equal(adopt(a, diff[1]), a.replace('Final.', 'Last.'))
  assert.equal(adopt(a, changes(a, c)[0]), c)
  assert.deepEqual(changes(a, a), [])
})

test('a single insertion or deletion preserves its neighbors, newline style and final newline', () => {
  for (const [a, b] of [
    ['Header.\n\nEnd.', 'Header.\n\nAdded.\n\nEnd.'],
    ['End.\n', 'Added.\n\nEnd.\n'],
    ['Header.\r\n', 'Header.\r\n\r\nAdded.\r\n'],
    ['Header.', 'Header.\n\nAdded.'],
    ['\\begin{document}\n\\end{document}', '\\begin{document}\nAdded.\n\\end{document}'],
    ['\\begin{document}\nFirst\nwrap.\n\\end{document}', '\\begin{document}\nFirst\nwrap.\n\nAdded.\n\\end{document}'],
    ['', 'Added.'],
  ]) {
    const ins = changes(a, b)
    assert.equal(ins.length, 1)
    assert.equal(ins[0].kind, 'insert')
    assert.equal(adopt(a, ins[0]), b)
    const del = changes(b, a)
    assert.equal(del.length, 1)
    assert.equal(del[0].kind, 'delete')
    assert.equal(adopt(b, del[0]), a)
  }
})

test('protects source commands and uneditable regions even when they span paragraphs', () => {
  const prose = 'Compare $a+b$ with \\cite{test} and \\ref{sec:x}.'
  const revised = prose.replace('Compare', 'Contrast')
  assert.equal(adopt(prose, changes(prose, revised)[0]), revised)
  for (const other of ['a+b', 'test', 'sec:x']) {
    assert.equal(changes(prose, prose.replace(other, 'new'))[0].reason, 'syntax')
  }
  for (const original of [
    '\\begin{verbatim}\nold\n\\end{verbatim}',
    '\\begin{equation}\nold\n\\end{equation}',
    '\\custom{\n\nold\n\n}',
    '\\begin\n{verbatim}\n\nold\n\n\\end{verbatim}',
    '\\iffalse\n\nold\n\n\\fi',
    '\\[\n\nold\n\n\\]',
    '\\documentclass{article}\nold\n\\begin{document}\n\\end{document}',
    'Some % old', 'A \\label{old}', '\\section{old}', '\\macro{old}', 'old \\input{file}',
  ]) {
    const edits = changes(original, original.replace('old', 'new'))
    assert.equal(edits.length, 1)
    assert.equal(edits[0].reason, 'syntax', original)
  }
  for (const unsafe of ['% comment', '\\input{file}', '\\cite{x}', '$a$', 'x\u202Ey', '#1', 'x_y']) {
    assert.equal(changes('Plain', unsafe)[0].reason, 'syntax')
  }
})

test('repetition, moves, uneven replacement groups and oversized diffs stay manual', () => {
  const repeated = 'Same.\n\nSame.'
  assert.equal(changes(repeated, 'Changed.\n\nSame.')[0].reason, 'ambiguous')
  assert.equal(changes(repeated, 'Same.\n\nNew.\n\nSame.')[0].reason, 'ambiguous')
  const moved = changes('One.\n\nTwo.', 'Two.\n\nOne.')
  assert.equal(moved.length, 2)
  assert.ok(moved.every(r => r.reason === 'ambiguous'))
  assert.ok(changes('One.\n\nTwo.', 'Merged.').every(r => r.reason === 'ambiguous'))
  assert.equal(changes('A', 'B'.repeat(20_000))[0].reason, 'size')
  const huge = changes('A', '%\n'.repeat(6_000))
  assert.ok(huge.length <= 4097 && huge.every(r => r.reason === 'size'))
})
