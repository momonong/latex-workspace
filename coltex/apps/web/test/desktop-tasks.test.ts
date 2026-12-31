import test from 'node:test'
import assert from 'node:assert/strict'
import {
  canCancel, compareIds, desktopError, eligible, looksSensitive, readPresets, taskGroups, texPaths,
  type DesktopDevice, type DesktopTask,
} from '../src/lib/desktop-tasks.ts'

const pc: DesktopDevice = {
  id: 'pc', name: 'Desk', tools: ['codex', 'claude'], online: false, expiresAt: '2027-01-01T00:00:00Z',
}
const task: DesktopTask = {
  id: 'one', requestId: 'batch', deviceId: pc.id, tool: 'codex', status: 'completed',
  path: 'ch/intro.tex', instruction: 'Polish', createdAt: '2026-12-31T10:00:00Z', draftId: 'draft-1',
}
const other: DesktopTask = { ...task, id: 'two', tool: 'claude', draftId: 'draft-2' }

test('an offline device may queue only available tools before expiry', () => {
  const expiry = Date.parse(pc.expiresAt)
  assert.equal(eligible(pc, pc.tools, expiry - 1), true)
  assert.equal(eligible(pc, ['codex'], expiry), false)
  assert.equal(eligible(undefined, pc.tools, 0), false)
  assert.equal(eligible(pc, [], 0), false)
  assert.equal(eligible(pc, ['codex', 'codex'], 0), false)
  assert.equal(eligible({ ...pc, tools: ['claude'] }, pc.tools, 0), false)
  assert.equal(eligible({ ...pc, expiresAt: '' }, pc.tools, 0), false)
})

test('only relative TeX sources are selectable', () => {
  assert.deepEqual(texPaths(['a.tex', 'ch/a.ltx', 'paper.bib', 'a.tex.bak', '../a.tex', '/a.tex']), ['a.tex', 'ch/a.ltx'])
})

test('history groups by request and compares distinct completed outputs only', () => {
  const later = { ...task, id: 'three', requestId: 'later', createdAt: '2026-12-31T11:00:00Z' }
  assert.deepEqual(taskGroups([task, later, other]), [[later], [task, other]])
  assert.deepEqual(compareIds([task, other], 'source'), ['draft-1', 'draft-2'])
  assert.deepEqual(compareIds([task], 'source'), ['draft-1'])
  for (const invalid of [later, task, { ...other, draftId: null }, { ...other, draftId: 'source' },
    { ...other, draftId: task.draftId }, { ...other, status: 'unknown' as const }]) {
    assert.deepEqual(compareIds([task, invalid], 'source'), [])
  }
})

test('cancellation stops at finalization and untrusted error details stay hidden', () => {
  assert.ok(canCancel('queued') && canCancel('running'))
  assert.ok(!canCancel('finishing') && !canCancel('completed') && !canCancel('unknown'))
  assert.equal(desktopError('private diagnostic', true), desktopError('unknown', true))
})

test('presets reject recognizable credentials, including opaque pairing codes', () => {
  assert.ok(looksSensitive('X'.repeat(43)))
  assert.deepEqual(readPresets(JSON.stringify(['潤飾', '潤飾', 'API_KEY=', '密碼', null, ' ', 'X'.repeat(43)])), ['潤飾'])
  assert.throws(() => readPresets('{}'))
})
