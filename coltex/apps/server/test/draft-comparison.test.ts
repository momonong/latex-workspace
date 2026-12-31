// All collaborators, drafts and document content below are synthetic.
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { cookieFrom, createTestApp } from './helpers.ts'

const original = 'First paragraph.\n\nWe measure five circles.\n\nStable anchor.\n\nOld conclusion.\n'
const revised = original.replace('five', 'nine').replace('Old', 'New')

async function fixture(t: TestContext) {
  const lab = await createTestApp()
  t.after(() => lab.close())
  const call = (cookie: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT', path: string, payload?: object) =>
    lab.app.inject({
      method, url: '/api' + path,
      headers: { cookie, ...(Buffer.isBuffer(payload) ? { 'content-type': 'application/octet-stream' } : {}) },
      payload,
    })
  const person = (username: string) => ({ username, name: username, password: randomBytes(24).toString('hex') + 'aZ8' })
  const owner = cookieFrom(await call('', 'POST', '/setup', person('author')))
  const first = (await call(owner, 'POST', '/projects', { name: 'Circle exercise' })).json()
  const a = '/projects/' + first.id
  const put = async (base: string, path: string, content: string | Buffer) => {
    const r = await call(owner, 'PUT', base + '/files/' + path, typeof content === 'string' ? Buffer.from(content) : content)
    assert.equal(r.statusCode, 204, r.body)
  }
  const path = 'chapter.tex'
  await put(a, path, original)
  await call(owner, 'PATCH', a, { rootFile: path })
  const other = (await call(owner, 'POST', a + '/drafts', { label: 'Alternate' })).json().id
  const b = '/projects/' + other
  await put(b, path, revised)
  const compare = (file?: string, who = owner) => call(who, 'POST', a + '/drafts/compare', { other, path: file })
  const proposal = ({ path, targetHash, sourceHash }: { path: string; targetHash: string; sourceHash: string }, row = 1) =>
    ({ path, targetHash, sourceHash, other, row })
  const adopt = (payload: object, who = owner) => call(who, 'POST', a + '/drafts/adopt', payload)
  return { lab, call, person, owner, first, other, a, b, path, put, compare, adopt, proposal }
}

test('one server-computed paragraph, both history checkpoints, no stale replay', async t => {
  const { lab, first, other, compare, adopt, path, proposal } = await fixture(t)
  const response = await compare()
  assert.equal(response.statusCode, 200, response.body)
  assert.match(String(response.headers['cache-control']), /no-store/)
  const data = response.json()
  assert.equal(data.path, path)
  assert.equal(data.canApply, true)
  assert.equal(data.rows[1].kind, 'replace')
  assert.equal(data.rows[1].reason, null)
  assert.ok(!('replacement' in data.rows[1]))
  const request = proposal(data)
  assert.equal((await adopt({ ...request, replacement: 'arbitrary text' })).statusCode, 400)
  assert.equal((await adopt(proposal(data, 0))).statusCode, 409)
  assert.equal((await adopt(proposal(data, 99))).statusCode, 409)
  const pair = await Promise.all([adopt(request), adopt(request)])
  assert.deepEqual(pair.map(r => r.statusCode).sort(), [200, 409])
  assert.equal((await adopt(request)).statusCode, 409)
  const expected = original.replace('five', 'nine')
  assert.equal((await lab.store.readFile(first.id, path)).toString(), expected)
  assert.equal((await lab.store.readFile(other, path)).toString(), revised)
  const { versions } = await lab.history.versions(first.id, { limit: 10 })
  for (const [title, text] of [['Before paragraph adoption', original], ['Adopted paragraph at ', expected]]) {
    const version = versions.find(v => v.message.startsWith(title) || v.labels.some(l => l.name.startsWith(title)))
    assert.ok(version, title)
    assert.equal((await lab.history.readFile(first.id, version.id, path))?.toString(), text)
  }
})

test('only active siblings with two editor grants are readable, only the owner can apply', async t => {
  const { owner, call, person, a, b, other, compare, adopt, proposal } = await fixture(t)
  const invite = (await call(owner, 'POST', '/admin/invites', {})).json()
  const editor = cookieFrom(await call('', 'POST', '/invites/' + invite.token + '/accept', person('editor')))
  const userId = (await call(editor, 'GET', '/auth/get-session')).json().user.id
  const unrelated = (await call(owner, 'POST', '/projects', { name: 'Other' })).json().id
  assert.equal((await call(owner, 'POST', a + '/drafts/compare', { other: unrelated })).statusCode, 400)
  assert.equal((await compare('../chapter.tex')).statusCode, 400)
  assert.equal((await compare(undefined, '')).statusCode, 401)
  await call(owner, 'POST', a + '/members', { userId, role: 'editor' })
  assert.equal((await compare(undefined, editor)).statusCode, 404)
  await call(owner, 'POST', b + '/members', { userId, role: 'reviewer' })
  assert.equal((await compare(undefined, editor)).statusCode, 403)
  assert.equal((await call(editor, 'GET', b + '/drafts/bibliography')).statusCode, 403)
  await call(owner, 'PATCH', b + '/members/' + userId, { role: 'editor' })
  const data = (await compare(undefined, editor)).json()
  assert.equal(data.canApply, false)
  assert.equal((await adopt(proposal(data), editor)).statusCode, 403)
  for (const state of ['archived', 'trashed']) {
    await call(owner, 'PATCH', '/me/projects', { projectIds: [other], [state]: true })
    assert.equal((await compare()).statusCode, 404)
    assert.equal((await adopt(proposal(data))).statusCode, 404)
    assert.equal((await call(owner, 'GET', b + '/drafts/bibliography')).statusCode, 404)
    await call(owner, 'PATCH', '/me/projects', { projectIds: [other], [state]: false })
    assert.equal((await compare()).statusCode, 200)
  }
})

test('missing and unsupported files can be inspected but never adopted', async t => {
  const { owner, call, a, b, path, put, compare, adopt, proposal } = await fixture(t)
  await put(a, 'target.tex', original)
  await put(b, 'source.tex', revised)
  await put(a, 'refs.bib', '@book{one, title={One}}')
  await put(b, 'refs.bib', '@book{two, title={Two}}')
  await put(a, 'figure.png', Buffer.from([0, 1]))
  await put(b, 'figure.png', Buffer.from([0, 2]))
  const missing = (await compare('third.tex')).json()
  assert.equal(missing.path, 'third.tex')
  assert.equal(missing.targetHash, null)
  assert.equal(missing.sourceHash, null)
  assert.deepEqual(missing.rows, [])
  assert.equal(missing.canApply, false)
  assert.ok(missing.files.some((f: { path: string; status: string; text: boolean }) =>
    f.path === 'figure.png' && !f.text && f.status === 'changed'))
  for (const file of ['target.tex', 'source.tex', 'refs.bib']) {
    const data = (await compare(file)).json()
    assert.equal(data.canApply, false)
    assert.ok(data.rows.length > 0)
    assert.ok(data.rows.every((r: { reason: string }) => r.reason === 'unsupported'))
    if (file === 'target.tex') assert.equal(data.rows[1].before, 'We measure five circles.')
    if (file === 'refs.bib') assert.equal((await adopt(proposal(data, 0))).statusCode, 409)
  }
  await put(a, path, 'See \\cite{one,absent}.')
  await put(b, path, 'See \\cite{two}.')
  const data = (await compare()).json()
  assert.equal(data.rows[0].reason, 'syntax')
  assert.equal((await adopt(proposal(data, 0))).statusCode, 409)
  const report = await call(owner, 'GET', a + '/drafts/bibliography')
  assert.match(String(report.headers['cache-control']), /no-store/)
  assert.equal(report.json().missing[0].key, 'absent')
})

test('a link created after comparison prevents overwriting a managed file even with identical bytes', async t => {
  const { call, owner, a, b, path, other, put, compare, adopt, proposal } = await fixture(t)
  const request = proposal((await compare()).json())
  await put(b, 'linked.tex', original)
  const link = await call(owner, 'POST', a + '/linked-files', {
    path, source: { kind: 'project_file', projectId: other, path: 'linked.tex' },
  })
  assert.equal(link.statusCode, 201)
  const data = (await compare()).json()
  assert.equal(data.targetHash, request.targetHash)
  assert.equal(data.canApply, false)
  assert.equal((await adopt(request)).statusCode, 409)
})

test('reject changed source, changed destination, and unflushed Yjs source edits inside the lock', async t => {
  const { owner, first, other, lab, call, a, b, put, path, compare, adopt, proposal } = await fixture(t)
  const request = proposal((await compare()).json())
  await put(b, path, revised + 'Later source.')
  assert.equal((await adopt(request)).statusCode, 409)
  await put(b, path, revised)
  await put(a, path, original + 'Later destination.')
  assert.equal((await adopt(request)).statusCode, 409)
  await put(a, path, original)
  const userId = (await call(owner, 'GET', '/auth/get-session')).json().user.id
  const docId = await lab.collab.resolveDoc(other, path)
  const conn = await lab.collab.hocuspocus.openDirectConnection(other + '/' + docId)
  try {
    let rechecks = 0
    const applied = await lab.collab.patchAgentText(first.id, path, userId, original, 0, 5, 'Edited', async () => {
      if (++rechecks === 2) conn.document!.getText('content').insert(0, 'Unsaved edit. ')
    }, { projectId: other, expected: revised })
    assert.equal(rechecks, 2)
    assert.equal(applied, false)
    assert.equal((await lab.store.readFile(first.id, path)).toString(), original)
  } finally {
    await conn.disconnect()
  }
})
