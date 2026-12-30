import assert from 'node:assert/strict'
import test from 'node:test'
import { grantActive, maySend, outcomeUnknown, type WritingAccess } from '../src/components/writing-access.ts'

const now = Date.UTC(2030, 0, 1)
const access: WritingAccess = {
  owner: false, projectEnabled: true, allowed: true, available: true, model: 'test-model',
  expiresAt: new Date(now + 1000).toISOString(),
  budgetCents: 10000, remainingCents: 240, usedCents: 13, heldCents: 52,
}

test('an editor uses personal access only inside an enabled project', () => {
  assert.equal(maySend(access, now), true)
  assert.equal(maySend({ ...access, projectEnabled: false }, now), false)
  const owner = { ...access, owner: true, allowed: false }
  assert.equal(grantActive(owner, now), true)
  assert.equal(maySend(owner, now), false)
})

test('an expired, incomplete or disabled grant never permits a send', () => {
  assert.equal(maySend(access, now + 1000), false)
  for (const change of [{ available: false }, { model: null }, { expiresAt: null }, { expiresAt: 'invalid' }]) {
    assert.equal(maySend({ ...access, ...change }, now), false)
  }
})

test('a cap alone or an incomplete allowance cannot enable a request', () => {
  for (const change of [{ remainingCents: 0 }, { remainingCents: 10001 }, { heldCents: -1 }, { usedCents: NaN }]) {
    assert.equal(maySend({ ...access, ...change }, now), false)
  }
})

test('preserve uncertain requests independently of the displayed balance', () => {
  for (const status of [undefined, 408, 409, 500, 502, 503, 504]) assert.equal(outcomeUnknown(status), true)
  for (const status of [400, 403, 413, 429]) assert.equal(outcomeUnknown(status), false)
})
