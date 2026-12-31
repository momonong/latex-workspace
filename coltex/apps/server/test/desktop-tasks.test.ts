// Synthetic owners and documents. The HTTP client and compiler run in memory.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { config } from '../src/config.ts'
import { cookieFrom, createTestApp } from './helpers.ts'

const origin = new URL(config.publicUrl).origin
const source = '\\documentclass{article}\n\\begin{document}\nWe count five circles.\n\\end{document}\n'
const tools = ['codex','claude']
const person = (username: string) => ({ username, name: username, password: randomBytes(27).toString('hex') + '9aA' })
type Lease = { id: string; lease: string }

async function fixture(t: TestContext) {
  const lab = await createTestApp()
  t.after(() => lab.close())
  const db = lab.db.$client
  const api = (cookie: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, payload?: object) =>
    lab.app.inject({ method, url: '/api' + path, headers: { cookie, origin,
      ...(Buffer.isBuffer(payload) ? { 'content-type': 'application/octet-stream' } : {}) }, payload })
  const owner = cookieFrom(await api('', 'POST', '/setup', person('author')))
  const project = (await api(owner, 'POST', '/projects', { name: 'Geometry exercise' })).json().id
  const base = '/projects/' + project
  const put = async (content: string, path = 'main.tex') => {
    const response = await api(owner, 'PUT', base + '/files/' + path, Buffer.from(content))
    assert.equal(response.statusCode, 204)
  }
  await put(source)
  const web = (path: string, payload?: object, who = owner) =>
    api(who, payload ? 'POST' : 'GET', '/desktop' + path, payload)
  const worker = (path: string, payload: object, token?: string) => lab.app.inject({
    method: 'POST', url: '/api/desktop' + path, payload, headers: token ? { authorization: 'Bearer ' + token } : {},
  })
  async function pair(name = 'Lab', enabled = tools) {
    const response = await web('/pair', {})
    assert.equal(response.statusCode, 200)
    assert.match(String(response.headers['cache-control']), /no-store/)
    const { code } = response.json()
    const auth = await worker('/redeem', { name, code, tools: enabled })
    assert.equal(auth.statusCode, 200)
    assert.match(String(auth.headers['cache-control']), /no-store/)
    const list = await web('/devices')
    const device = list.json().devices.find((d: {name:string}) => d.name === name)
    assert.deepEqual(device.tools, enabled)
    assert.equal(device.online, false)
    assert.equal(list.body.includes(auth.json().token), false)
    return { token: auth.json().token as string, id: device.id as string }
  }
  const device = await pair()
  const path = base + '/tasks'
  const request = (overrides: object = {}) => ({
    deviceId: device.id, path: 'main.tex', requestId: randomUUID(), tools: ['codex'],
    instruction: 'Change five to nine.', ...overrides,
  })
  const submit = async (payload = request()) => {
    const response = await web(path, payload)
    assert.equal(response.statusCode, 200, response.body)
    return response.json().tasks[0]
  }
  const task = async (id: string) => (await web(path)).json().tasks.find((row: {id:string}) => row.id === id)
  const claim = async (token = device.token, available = tools) => {
    const response = await worker('/claim', { tools: available }, token)
    assert.equal(response.statusCode, 200)
    return response.json().task
  }
  const finish = ({ id, lease }: Lease, detail: object = { edits: [{ before: 'five', after: 'nine' }], summary: 'Revised count.' },
    token = device.token) => worker('/tasks/' + id + '/finish', { lease, ...detail }, token)
  const beat = ({ id, lease }: Lease, token = device.token) => worker('/tasks/' + id + '/heartbeat', { lease }, token)
  const cancel = (id: string) => web('/tasks/' + id + '/cancel', {})
  return { lab, db, api, owner, project, base, put, web, worker, pair, device, path, request, submit, task, claim, finish, beat, cancel }
}

test('one-time pairing, credential separation, expiration and owner-only dispatch', async t => {
  const { lab, db, owner, api, base, web, worker, device, path, request, pair } = await fixture(t)
  assert.equal((await web('/devices', undefined, '')).statusCode, 401)
  const csrf = await lab.app.inject({ method: 'POST', url: '/api/desktop/pair', headers: { cookie: owner }, payload: {} })
  assert.equal(csrf.statusCode, 403)
  assert.match(String(csrf.headers['cache-control']), /no-store/)
  assert.equal((await web('/claim', { tools })).statusCode, 403)
  const mixed = await lab.app.inject({ method: 'POST', url: '/api/desktop/claim', payload: { tools },
    headers: { cookie: owner, authorization: 'Bearer ' + device.token } })
  assert.equal(mixed.statusCode, 403)
  const code = async () => (await web('/pair', {})).json().code as string
  const redeem = (value: string) => worker('/redeem', { name: 'Notebook', tools, code: value })
  const old = await code()
  const current = await code()
  assert.equal((await redeem(old)).statusCode, 403)
  assert.equal((await db.query('SELECT 1 FROM desktop_pairs WHERE code_digest=$1', [current])).rowCount, 0)
  assert.equal((await db.query('SELECT 1 FROM desktop_devices WHERE token_digest=$1', [device.token])).rowCount, 0)
  const exchanges = await Promise.all([redeem(current), redeem(current)])
  assert.deepEqual(exchanges.map(r => r.statusCode).sort(), [200,403])
  const expired = await code()
  await db.query("UPDATE desktop_pairs SET expires_at=now()-interval '1 second'")
  assert.equal((await redeem(expired)).statusCode, 403)
  const other = await pair('Single tool', ['claude'])
  assert.equal((await web(path, request({ deviceId: other.id }))).statusCode, 403)
  for (const change of [{ path: '../main.tex' }, { path: '.folder/a.tex' }, { path: 'main.bib' },
    { tools: ['codex','codex'] }, { tools: ['shell'] }, { command: 'extra' }, { instruction: ' ' }, { instruction: 'a'.repeat(3001) }]) {
    const response = await web(path, request(change))
    assert.equal(response.statusCode, 400)
    assert.deepEqual(response.json(), { error: 'invalid' })
  }
  const invite = (await api(owner, 'POST', '/admin/invites', {})).json()
  const editor = cookieFrom(await api('', 'POST', '/invites/' + invite.token + '/accept', person('editor')))
  const userId = (await api(editor, 'GET', '/auth/get-session')).json().user.id
  assert.equal((await api(owner, 'POST', base + '/members', { userId, role: 'editor' })).statusCode, 201)
  assert.equal((await web(path, undefined, editor)).statusCode, 403)
  assert.equal((await web(path, request(), editor)).statusCode, 403)
  assert.equal((await web('/devices/' + device.id + '/revoke', {}, editor)).statusCode, 403)
  assert.deepEqual((await web('/devices', undefined, editor)).json().devices, [])
  await db.query('UPDATE desktop_devices SET expires_at=now() WHERE id=$1', [device.id])
  assert.equal((await worker('/claim', { tools }, device.token)).statusCode, 403)
  assert.equal((await web(path, request())).statusCode, 403)
})

test('mobile retries, parallel tools, single lease and exactly one new private compiled draft', async t => {
  const { lab, db, project, web, device, path, request, submit, task, claim, finish, beat, cancel, pair } = await fixture(t)
  const body = request({ tools })
  const posted = await Promise.all([web(path, body), web(path, body)])
  assert.equal(posted[0].statusCode, 200, posted[0].body)
  assert.deepEqual(posted[0].json(), posted[1].json())
  assert.equal(posted[0].json().tasks.length, 2)
  assert.equal((await web(path, { ...body, instruction: 'Different request' })).statusCode, 409)
  const other = await pair('Other')
  assert.equal(await claim(other.token), null)
  const polls = await Promise.all([claim(device.token, ['codex']), claim(device.token, ['codex'])])
  assert.equal(polls.filter(Boolean).length, 1)
  const first = polls.find(Boolean)
  assert.equal(first.text, source)
  assert.equal(first.tool, 'codex')
  assert.deepEqual(Object.keys(first).sort(), ['id','instruction','lease','path','text','tool'])
  assert.equal((await db.query('SELECT 1 FROM desktop_tasks WHERE lease_digest=$1', [first.lease])).rowCount, 0)
  assert.equal((await beat(first, other.token)).statusCode, 409)
  assert.equal((await beat({ ...first, lease: device.token })).statusCode, 409)
  assert.equal((await beat(first)).statusCode, 200)
  const second = await claim()
  assert.equal(second.tool, 'claude')
  assert.equal(await claim(), null)
  assert.equal((await finish(second, { error: 'blocked' })).statusCode, 200)
  assert.equal((await task(second.id)).error, 'blocked')
  assert.equal((await finish(first, { error: 'failed', summary: 'extra' })).statusCode, 400)
  assert.equal((await finish(first, { edits: [], summary: '' })).statusCode, 400)
  const started = Promise.withResolvers<void>()
  const done = Promise.withResolvers<void>()
  lab.compiler.wait = async () => { started.resolve(); await done.promise }
  const completion = finish(first)
  await Promise.race([started.promise, completion.then(r => assert.fail('Unexpected finish response ' + r.statusCode))])
  try {
    assert.equal((await task(first.id)).status, 'finishing')
    assert.equal((await cancel(first.id)).statusCode, 409)
    assert.equal((await finish(first)).statusCode, 409)
  } finally {
    done.resolve()
  }
  assert.equal((await completion).statusCode, 200)
  assert.equal((await finish(first)).statusCode, 409)
  const result = await task(first.id)
  assert.equal(result.status, 'completed')
  assert.equal(result.build, 'success')
  assert.equal(result.summary, 'Revised count.')
  assert.ok(result.draftId && result.draftId !== project && result.label)
  assert.deepEqual(lab.compiled, [result.draftId])
  assert.equal((await lab.store.readFile(project, 'main.tex')).toString(), source)
  assert.equal((await lab.store.readFile(result.draftId, 'main.tex')).toString(), source.replace('five', 'nine'))
  assert.equal((await db.query('SELECT 1 FROM project_members WHERE project_id=$1', [result.draftId])).rowCount, 1)
  assert.equal((await submit(body)).id, first.id)
  assert.equal(await claim(), null)
  await db.query('UPDATE project_members SET archived_at=now() WHERE project_id=$1', [result.draftId])
  assert.equal((await task(first.id)).draftId, null)
})

test('cancellation, unknown outcomes, lease expiry and changed source never replay or overwrite', async t => {
  const { lab, db, put, request, submit, task, claim, finish, beat, cancel } = await fixture(t)
  const pending = await submit()
  assert.equal((await cancel(pending.id)).statusCode, 200)
  assert.equal(await claim(), null)
  const queued = await submit()
  await db.query('UPDATE desktop_tasks SET expires_at=now() WHERE id=$1', [queued.id])
  assert.equal((await task(queued.id)).status, 'expired')
  assert.equal(await claim(), null)
  await submit()
  const live = await claim()
  assert.equal((await cancel(live.id)).statusCode, 200)
  assert.equal((await beat(live)).statusCode, 409)
  assert.equal((await finish(live)).statusCode, 409)
  const retry = request()
  await submit(retry)
  const lost = await claim()
  await db.query('UPDATE desktop_tasks SET lease_expires_at=now() WHERE id=$1', [lost.id])
  assert.equal((await finish(lost)).statusCode, 409)
  assert.equal((await submit(retry)).status, 'unknown')
  assert.equal(await claim(), null)
  await submit()
  const unknown = await claim()
  assert.equal((await finish(unknown, { error: 'unknown' })).statusCode, 200)
  assert.equal((await task(unknown.id)).status, 'unknown')
  const stale = await submit()
  await put('New appendix', 'appendix.tex')
  assert.equal(await claim(), null)
  assert.equal((await task(stale.id)).error, 'stale')
  await submit()
  const drifted = await claim()
  await put(source.replace('five', 'six'))
  assert.equal((await finish(drifted)).statusCode, 409)
  assert.equal((await task(drifted.id)).error, 'stale')
  assert.equal((await db.query('SELECT 1 FROM projects')).rowCount, 1)
  assert.deepEqual(lab.compiled, [])
})

test('archive, revoke and account changes permanently invalidate outstanding access', async t => {
  const { db, web, worker, owner, api, project, device, path, submit, task, claim, finish, beat, pair } = await fixture(t)
  await submit()
  const pending = await claim()
  for (const archived of [true, false]) {
    await api(owner, 'PATCH', '/me/projects', { projectIds: [project], archived })
    assert.equal((await web(path)).statusCode, archived ? 403 : 200)
  }
  assert.equal((await task(pending.id)).status, 'cancelled')
  assert.equal((await finish(pending)).statusCode, 409)
  await submit()
  const running = await claim()
  assert.equal((await web('/devices/' + device.id + '/revoke', {})).statusCode, 200)
  assert.equal((await beat(running)).statusCode, 403)
  assert.equal((await finish(running)).statusCode, 403)
  assert.equal((await task(running.id)).status, 'cancelled')
  const fresh = await pair('New device')
  const { code } = (await web('/pair', {})).json()
  await db.query("UPDATE \"user\" SET username='newowner' WHERE username='author'")
  assert.equal((await worker('/claim', { tools }, fresh.token)).statusCode, 403)
  assert.equal((await worker('/redeem', { code, name: 'Laptop', tools })).statusCode, 403)
})

test('two-tool limits are atomic and a pruned receipt cannot dispatch a second time', async t => {
  const { db, web, path, request, submit, cancel } = await fixture(t)
  const first = request()
  const active = await submit(first)
  for (let n = 0; n < 4; n++) await submit(request({ tools }))
  const over = await web(path, request({ tools }))
  assert.equal(over.statusCode, 429)
  assert.deepEqual(over.json(), { error: 'limit' })
  assert.equal((await db.query("SELECT 1 FROM desktop_tasks WHERE status='queued'")).rowCount, 9)
  await submit()
  assert.equal((await web(path, request())).statusCode, 429)
  assert.equal((await cancel(active.id)).statusCode, 200)
  assert.equal((await submit(first)).status, 'cancelled')
  // Mimic removal of old task details, leaving only the receipt in this isolated fixture.
  await db.query('DELETE FROM desktop_tasks')
  assert.equal((await web(path, first)).statusCode, 409)
  for (let n = 0; n < 10; n++) {
    const submitted = request({ tools })
    await submit(submitted)
    await db.query("UPDATE desktop_tasks SET status='cancelled' WHERE request_id=$1", [submitted.requestId])
  }
  assert.equal((await web(path, request())).statusCode, 429)
  assert.equal(Number((await db.query('SELECT sum(quantity) AS total FROM desktop_requests')).rows[0].total), 30)
})
test('only unique independent replacements inside ordinary prose can be materialized', async () => {
  const { revise } = await import('../src/desktop/snapshots.ts')
  const original = source.replace('five circles.', 'five circles $r$ \\cite{result}.')
  assert.equal(revise(original, [{ before: 'five', after: 'ten' }, { before: 'We count', after: 'There are' }]),
    original.replace('We count five', 'There are ten'))
  for (const [before, after] of [['article', 'book'], ['r$', 's$'], ['result', 'secret'], ['five', '^^5c'],
    ['five', '\\input{more}'], ['We', 'We\u202e'], ['five', 'new\n\nparagraph'], ['five', '%'], ['e', 'a']]) {
    assert.throws(() => revise(original, [{ before, after }]))
  }
  assert.throws(() => revise(original, [{ before: 'five', after: 'six' }, { before: 'five circles', after: 'one' }]))
})

test('revocation during the fork rolls back both draft and first group', async t => {
  const { lab, submit, claim, finish, db, web, device, project } = await fixture(t)
  await submit()
  const live = await claim()
  const create = lab.store.createProject.bind(lab.store)
  let copied = false
  lab.store.createProject = async (id, files, folders) => {
    await create(id, files, folders)
    copied = true
    assert.equal((await web('/devices/' + device.id + '/revoke', {})).statusCode, 200)
  }
  assert.equal((await finish(live)).statusCode, 403)
  assert.ok(copied)
  assert.deepEqual((await db.query('SELECT id, draft_group FROM projects')).rows, [{ id: project, draft_group: null }])
  assert.deepEqual(lab.compiled, [])
})
