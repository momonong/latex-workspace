import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createTestApp, cookieFrom } from './helpers.ts'

test('single-use manager delegation, concurrent last slot, grant lock, independent projects', async t => {
  const { app, db, close } = await createTestApp()
  t.after(close)
  const api = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, cookie = '', payload?: object) =>
    app.inject({ method, url: '/api' + path, headers: { cookie, origin: 'http://localhost:3000' }, payload })
  const account = (username: string) => ({ username, password: randomBytes(16).toString('hex') + 'A7!' })
  const site = cookieFrom(await api('POST', '/setup', '', account('siteowner')))
  const path = '/admin/invites'
  const grant = { inviteLimit: 5, aiEnabled: true, budgetCents: 10000 }
  const invitation = await api('POST', path, site, { role: 'manager', allowance: grant })
  assert.equal(invitation.statusCode, 201)
  const link = (token: string) => '/invites/' + token + '/accept'
  const enroll = link(invitation.json().token)
  const manager = cookieFrom(await api('POST', enroll, '', account('teamlead')))
  assert.equal((await api('POST', enroll, '', account('secondlead'))).statusCode, 410)
  const find = async (name: string) => (await api('GET', '/admin/users', site)).json().find((u: {username: string}) => u.username === name)
  const lead = await find('teamlead')
  const limits = '/admin/users/' + lead.id + '/allowance'
  assert.equal(lead.role, 'manager')
  assert.deepEqual((await api('GET', limits, site)).json(), { ...grant, reserved: 0, accepted: 0, available: false, usedCents: 0, heldCents: 0 })
  assert.equal((await api('GET', limits, manager)).statusCode, 403)
  assert.equal((await api('PUT', limits, manager, grant)).statusCode, 403)
  assert.equal((await api('PUT', limits, site, { ...grant, budgetCents: 1.5 })).statusCode, 400)
  assert.equal((await api('POST', path, manager, { allowance: grant })).statusCode, 403)
  assert.equal((await api('POST', path, manager, { role: 'manager' })).statusCode, 403)
  const attempts = await Promise.all(Array.from({ length: 7 }, () => api('POST', path, manager, {})))
  const links = attempts.filter(r => r.statusCode === 201).map(r => r.json())
  assert.equal(links.length, 5)
  assert.equal(attempts.filter(r => r.statusCode === 403).length, 2)
  assert.ok(links.every(r => r.invite.role === 'user'))
  assert.equal((await api('DELETE', path + '/' + links[1].invite.id, manager)).statusCode, 204)
  await db.$client.query("UPDATE invites SET expires_at=now()-interval '1 second' WHERE id=$1", [links[2].invite.id])
  assert.deepEqual((await api('GET', '/admin/invitation-slots', manager)).json(), { inviteLimit: 5, accepted: 0, reserved: 3 })
  const claim = link(links[0].token)
  assert.equal((await api('PUT', limits, site, { ...grant, inviteLimit: 2 })).statusCode, 200)
  assert.equal((await api('POST', claim, '', account('blocked'))).statusCode, 403)
  await api('PUT', limits, site, { ...grant, inviteLimit: 3 })
  const [first, second] = await Promise.all(['membera', 'memberb'].map(name => api('POST', claim, '', account(name))))
  assert.deepEqual([first.statusCode, second.statusCode].sort(), [200,410])
  const member = cookieFrom(first.statusCode === 200 ? first : second)
  const learner = await find(first.statusCode === 200 ? 'membera' : 'memberb')
  assert.equal(learner.role, 'user')
  assert.equal(learner.managerId, lead.id)
  assert.deepEqual((await api('GET', '/admin/users/' + learner.id + '/allowance', site)).json(),
    { inviteLimit: 0, aiEnabled: false, budgetCents: 0, available: false, usedCents: 0, heldCents: 0, reserved: 0, accepted: 0 })
  assert.equal((await api('POST', path, member, {})).statusCode, 403)
  assert.equal((await api('POST', path, manager, {})).statusCode, 403)
  const project = async (cookie: string) => {
    const res = await api('POST', '/projects', cookie, { name: 'Prisms', template: 'article' })
    assert.equal(res.statusCode, 201)
    return '/projects/' + res.json().id
  }
  const one = await project(manager)
  const two = await project(member)
  assert.equal((await api('GET', one, member)).statusCode, 404)
  assert.equal((await api('GET', two, manager)).statusCode, 404)
  const ai = one + '/writing'
  assert.deepEqual((await api('GET', ai, manager)).json(),
    { owner: true, projectEnabled: false, allowed: true, budgetCents: 10000, remainingCents: 0, model: null, expiresAt: null, available: false, usedCents: 0, heldCents: 0 })
  assert.equal((await api('PUT', ai, manager, { enabled: true })).statusCode, 503)
  assert.equal((await api('POST', ai, manager, { consent: true, requestId: randomUUID(), instruction: 'Polish', text: 'Prisms' })).statusCode, 503)
  assert.equal((await api('GET', ai, member)).statusCode, 404)
  assert.equal((await api('POST', one + '/members', manager, { userId: learner.id, role: 'editor' })).statusCode, 201)
  assert.equal((await api('GET', one, member)).json().role, 'editor')
  assert.equal((await api('PUT', ai, member, { enabled: true })).statusCode, 403)
  assert.equal((await api('GET', ai, member)).json().allowed, false)
})
