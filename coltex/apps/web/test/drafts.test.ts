// LaTeX Workspace · 2026-12-23
import test from 'node:test'
import assert from 'node:assert/strict'
import type { ProjectSummary } from '@coltex/shared'
import { groupVersions, nextLabel, versionTitle } from '../src/components/drafts.ts'

function row(id: string, label?: string, group = 'family'): ProjectSummary {
  return {
    id, name: 'Untitled', createdAt: id, updatedAt: id, engine: 'auto', rootFile: 'main.tex',
    spellCheckLanguage: '', ownerId: 'owner', role: 'owner', archived: false, trashed: false, tagIds: [],
    ownerName: 'Lab', memberCount: 1, draft: label ? { label, group } : undefined,
  }
}

test('group only by family and pick the remembered version without changing project order', () => {
  const recent = row('3', 'B'), old = row('1', 'A'), other = row('2', 'A', 'other')
  const one = row('4'), two = row('5')
  const list = [recent, other, old, one, two]
  const { shown, groups } = groupVersions(list, () => old.id)
  assert.deepEqual(shown, [old, other, one, two])
  assert.deepEqual(groups.get('family'), [old,recent])
  assert.deepEqual(groupVersions(list, () => null).shown, [recent,other,one,two])
  assert.equal(versionTitle(old), 'Untitled · A')
  assert.equal(versionTitle(one), 'Untitled')
})

test('a remembered version outside the current view is never added back', () => {
  const visible = row('1', 'A')
  const { shown, groups } = groupVersions([visible], () => 'private')
  assert.deepEqual(shown, [visible])
  assert.deepEqual(groups.get('family'), [visible])
})

test('the first suggestion is B, then skip existing labels including lowercase names', () => {
  assert.equal(nextLabel([row('1')]), 'B')
  assert.equal(nextLabel([row('1','b'),row('2','D')]), 'C')
  const alphabet = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(label => row(label,label))
  assert.equal(nextLabel([...alphabet,row('last','27')]), '28')
})
