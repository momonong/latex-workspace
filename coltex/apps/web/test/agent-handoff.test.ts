import assert from 'node:assert/strict'
import test from 'node:test'
import { agentTask, taskNames } from '../src/lib/agent-handoff.ts'

const id = 'z0Azq8b9K41Z'
test('both local tools prefill exactly the displayed task and no other parameters', () => {
  for (const zh of [true, false]) {
    const names = taskNames(zh)
    assert.equal(new Set(names).size, 4)
    const prompts = new Set<string>()
    for (const index of names.keys()) {
      const task = agentTask(id, index, zh)!
      assert.ok(task.prompt.includes(id))
      assert.ok(task.prompt.includes('list_projects'))
      assert.ok(task.prompt.length < 5000)
      prompts.add(task.prompt)
      assert.equal(task.codex, 'codex://new?prompt=' + encodeURIComponent(task.prompt))
      assert.equal(task.claude, 'claude-cli://open?q=' + encodeURIComponent(task.prompt))
      for (const href of [task.codex, task.claude]) {
        const url = new URL(href)
        assert.deepEqual([...url.searchParams.values()], [task.prompt])
        assert.equal(url.hash, '')
        assert.ok(href.length < 2048)
      }
    }
    assert.equal(prompts.size, names.length)
  }
})

test('invalid draft identifiers and template choices never create a task', () => {
  for (const bad of ['', 'unknown', id + '\n', id + '&cwd=/tmp', id + '?q=other', 'file://local', 'x'.repeat(13)]) {
    assert.equal(agentTask(bad, 0, true), null)
  }
  for (const bad of [-1, 4, NaN, 0.5]) assert.equal(agentTask(id, bad, false), null)
  assert.notEqual(agentTask(id, 0, true)?.prompt, agentTask('q6cgF7TSt5Tr', 0, true)?.prompt)
  assert.ok(agentTask(id, 3, true)?.prompt.includes('convert_to_template'))
})
