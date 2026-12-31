import test from 'node:test'
import assert from 'node:assert/strict'
import { alignComparisons, changedGroup, adoptionRequest, type Comparison, type Passage } from '../src/components/draft-comparison.ts'

const first: Passage = { before: 'Heading', after: 'Heading', kind: 'same', line: 1, otherLine: 1, reason: null }
const insert: Passage = { ...first, before: '', after: 'Extra', kind: 'insert' }
const replace: Passage = { ...first, line: 3, before: 'Old', after: 'New', kind: 'replace' }
const result: Comparison = { path: 'main.tex', files: [], targetHash: 'A', sourceHash: 'B', canApply: true, rows: [first, insert, replace] }

test('three versions align on the original, retaining each unfiltered server index', () => {
  const c: Comparison = { ...result, sourceHash: 'C', rows: [insert, first, insert, insert, { ...replace, after: 'Other' }] }
  const items = alignComparisons([result, c])!.filter(changedGroup)
  assert.equal(items.length, 5)
  assert.equal(items[0]!.choices[0], undefined)
  assert.equal(items[0]!.choices[1]?.index, 0)
  const last = items.at(-1)!
  assert.equal(last.original?.before, 'Old')
  assert.deepEqual(last.choices.map(c => c?.index), [2, 4])
  assert.deepEqual(adoptionRequest(c, 'idC', last.choices[1]!.index), {
    path: 'main.tex', other: 'idC', targetHash: 'A', sourceHash: 'C', row: 4,
  })
})

test('never align inconsistent snapshots, paths or segmentation', () => {
  for (const update of [{ path: 'part.tex' }, { targetHash: 'changed' }, { rows: [first] }, { rows: [{ ...first, line: 4 }, replace] }]) {
    assert.equal(alignComparisons([result, { ...result, ...update }]), null)
  }
})

test('invalid selections, unsafe changes and missing write access cannot produce a request', () => {
  for (const update of [{ canApply: false }, { sourceHash: null }, { targetHash: null }, { path: null },
    { rows: [first, insert, { ...replace, reason: 'syntax' as const }] }]) {
    assert.equal(adoptionRequest({ ...result, ...update }, 'id', 2), null)
  }
  for (const index of [0, -1, 3]) assert.equal(adoptionRequest(result, 'id', index), null)
})
