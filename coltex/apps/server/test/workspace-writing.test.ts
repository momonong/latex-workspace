// Fully synthetic users, projects and provider responses. No external requests.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createTestApp, cookieFrom } from './helpers.ts'
import type { GrantClient } from '../src/workspace/writing.ts'

const request = () => ({ requestId: randomUUID(), instruction: 'Make concise', text: 'Two triangles', consent: true })
async function fixture(t: TestContext) {
  const grant = {
    id: 'trial-one', model: 'synthetic', expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    capMicros: 100_000_000, holdMicros: 100_000,
  }
  const calls: Parameters<GrantClient['generate']>[0][] = []
  const provider: GrantClient = {
    async getGrant() { return grant },
    async generate(input) { calls.push(input); return { text: 'A pair', costMicros: 20_001 } },
  }
  const { db, app, close } = await createTestApp({ writingClient: provider })
  t.after(close)
  const api = (who: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH', path: string, payload?: object) =>
    app.inject({ method, url: '/api' + path, headers: { cookie: who, origin: 'http://localhost:3000' }, payload })
  const person = (username: string) => ({ username, password: randomBytes(20).toString('hex') + 'Az8!' })
  const owner = cookieFrom(await api('', 'POST', '/setup', person('teamowner')))
  const invite = (await api(owner, 'POST', '/admin/invites', {})).json()
  const editor = cookieFrom(await api('', 'POST', '/invites/' + invite.token + '/accept', person('coeditor')))
  const id = async (who: string): Promise<string> => (await api(who, 'GET', '/auth/get-session')).json().user.id
  const ownerId = await id(owner), editorId = await id(editor)
  const project = async () => {
    const path = '/projects/' + (await api(owner, 'POST', '/projects', { name: 'Polygon' })).json().id
    assert.equal((await api(owner, 'POST', path + '/members', { userId: editorId, role: 'editor' })).statusCode, 201)
    return path
  }
  const path = await project(), ai = path + '/writing'
  const limits = (uid: string) => '/admin/users/' + uid + '/allowance'
  const set = async (uid: string, budgetCents: number, aiEnabled = true) => {
    const response = await api(owner, 'PUT', limits(uid), { aiEnabled, budgetCents, inviteLimit: 0 })
    assert.equal(response.statusCode, 200)
    return response.json()
  }
  const toggle = (enabled: boolean, url = ai) => api(owner, 'PUT', url, { enabled })
  return { db, grant, calls, provider, api, owner, editor, ownerId, editorId, path, project, ai, limits, set, toggle }
}

test('writing requires owner consent, explicit per-request consent and independent account access', async t => {
  const { db, grant, calls, provider, api, owner, editor, ownerId, editorId, path, ai, set, toggle } = await fixture(t)
  const info = (await toggle(true)).json()
  assert.equal(info.projectEnabled, true)
  assert.equal(info.allowed, false)
  assert.equal(info.model, grant.model)
  assert.equal(info.expiresAt, grant.expiresAt)
  assert.equal((await api(owner, 'POST', ai, request())).statusCode, 403)
  assert.equal((await api(editor, 'POST', ai, request())).statusCode, 403)
  await set(editorId, 10000)
  assert.equal((await api(editor, 'PUT', ai, { enabled: false })).statusCode, 403)
  assert.equal((await api('', 'POST', ai, request())).statusCode, 401)
  const member = path + '/members/' + editorId
  assert.equal((await api(owner, 'PATCH', member, { role: 'reviewer' })).statusCode, 204)
  assert.equal((await api(editor, 'POST', ai, request())).statusCode, 403)
  assert.equal((await api(owner, 'PATCH', member, { role: 'editor' })).statusCode, 204)
  for (const patch of [
    { consent: undefined }, { consent: false }, { consent: 1 }, { requestId: 'arbitrary' },
    { instruction: ' ' }, { instruction: 'x'.repeat(4001) }, { text: 'x'.repeat(12001) },
    { model: grant.model }, { grantId: grant.id }, { extra: {} },
  ]) assert.equal((await api(editor, 'POST', ai, { ...request(), ...patch })).statusCode, 400)
  assert.equal((await api(editor, 'POST', ai + '?model=other', request())).statusCode, 400)
  assert.equal(calls.length, 0)
  const payload = request()
  const result = await api(editor, 'POST', ai, payload)
  assert.equal(result.statusCode, 200)
  assert.deepEqual(result.json(), { text: 'A pair' })
  assert.deepEqual(calls, [{ grantId: grant.id, requestId: payload.requestId, instruction: payload.instruction, text: payload.text }])
  const ledger = (await db.$client.query('SELECT * FROM workspace_writing_ledger')).rows
  assert.equal(ledger.length, 1)
  assert.equal(Number(ledger[0].cost_micros), 20_001)
  assert.doesNotMatch(JSON.stringify(ledger), /Make concise|Two triangles|A pair/)
  assert.equal((await api(editor, 'POST', ai, payload)).statusCode, 409)
  assert.equal((await api(owner, 'POST', path + '/transfer', { userId: editorId })).statusCode, 204)
  assert.equal((await api(editor, 'POST', path + '/transfer', { userId: ownerId })).statusCode, 204)
  assert.equal((await api(editor, 'GET', ai)).json().projectEnabled, false)
  assert.equal((await api(editor, 'POST', ai, request())).statusCode, 403)
  await toggle(true)
  grant.expiresAt = new Date(0).toISOString()
  assert.equal((await api(editor, 'POST', ai, request())).statusCode, 503)
  assert.equal((await toggle(false)).json().projectEnabled, false)
  provider.getGrant = async () => { throw new Error('offline') }
  assert.equal((await toggle(true)).statusCode, 503)
  assert.equal(calls.length, 1)
})

test('one durable hold across projects, revoked access, lower caps, and grant rotation', async t => {
  const { grant, provider, calls, api, owner, editor, editorId, ai, project, set, toggle, limits } = await fixture(t)
  await set(editorId, 10)
  const other = await project() + '/writing'
  await toggle(true)
  await toggle(true, other)
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  const generate = provider.generate
  provider.generate = async input => {
    started.resolve()
    await release.promise
    return generate(input)
  }
  const payload = request()
  const first = Promise.resolve(api(editor, 'POST', ai, payload))
  try {
    await Promise.race([started.promise, first.then(r => assert.fail('Did not reserve: ' + r.statusCode))])
    const held = (await api(owner, 'GET', limits(editorId))).json()
    assert.equal(held.heldCents, 10)
    assert.equal(held.usedCents, 0)
    assert.equal((await api(editor, 'POST', other, payload)).statusCode, 409)
    assert.equal((await api(editor, 'POST', other, request())).statusCode, 429)
    assert.equal((await set(editorId, 2, false)).heldCents, 10)
    assert.equal((await api(editor, 'POST', other, request())).statusCode, 403)
  } finally {
    release.resolve()
  }
  assert.equal((await first).statusCode, 200)
  grant.id = 'trial-two'
  const stats = await set(editorId, 12)
  assert.equal(stats.usedCents, 3)
  assert.equal(stats.heldCents, 0)
  // Exactly one microdollar short, even after changing project and grant.
  assert.equal((await api(editor, 'POST', other, request())).statusCode, 429)
  await set(editorId, 13)
  assert.equal((await api(editor, 'POST', other, { ...request(), text: '' })).statusCode, 200)
  assert.equal(calls.length, 2)
})

test('the final site reservation is atomic and survives user and project deletion', async t => {
  const { db, grant, calls, api, owner, editor, ownerId, editorId, path, ai, set, toggle, project } = await fixture(t)
  grant.capMicros = grant.holdMicros
  await set(ownerId, 10000)
  await set(editorId, 10000)
  const other = await project() + '/writing'
  await toggle(true)
  await toggle(true, other)
  const results = await Promise.all([api(editor, 'POST', ai, request()), api(owner, 'POST', other, request())])
  assert.deepEqual(results.map(r => r.statusCode).sort(), [200, 429])
  assert.equal(calls.length, 1)
  assert.equal((await api(owner, 'DELETE', path)).statusCode, 204)
  assert.equal((await api(owner, 'DELETE', '/admin/users/' + editorId)).statusCode, 204)
  assert.equal((await api(owner, 'POST', other, request())).statusCode, 429)
  assert.equal((await db.$client.query('SELECT count(*)::int AS n FROM workspace_writing_ledger')).rows[0].n, 1)
})

test('unknown or malformed provider outcomes never release holds or leak private errors', async t => {
  const { db, grant, provider, api, owner, ownerId, ai, set, toggle, limits } = await fixture(t)
  await set(ownerId, 10000)
  await toggle(true)
  let attempts = 0
  for (const bad of [null, { text: '', costMicros: 12 }, { text: 'bad', costMicros: grant.holdMicros + 1 }]) {
    provider.generate = async () => {
      attempts++
      if (!bad) throw new Error('synthetic private error')
      return bad
    }
    const payload = request()
    const failed = await api(owner, 'POST', ai, payload)
    assert.equal(failed.statusCode, 503)
    assert.doesNotMatch(failed.body, /synthetic private error/)
    assert.equal((await api(owner, 'POST', ai, payload)).statusCode, 409)
    const status = (await api(owner, 'GET', limits(ownerId))).json()
    assert.equal(status.heldCents, attempts * 10)
    assert.equal(status.usedCents, 0)
  }
  assert.equal(attempts, 3)
  const rows = (await db.$client.query('SELECT * FROM workspace_writing_ledger')).rows
  assert.equal(rows.length, 3)
  assert.doesNotMatch(JSON.stringify(rows), /synthetic private error|Make concise|Two triangles/)
})
