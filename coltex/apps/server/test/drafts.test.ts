// LaTeX Workspace · all accounts, assets and version names are synthetic.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { cookieFrom, createTestApp } from './helpers.ts'

test('editable drafts copy a saved tree, keep distinct access and never replace siblings', async t => {
  const lab = await createTestApp()
  t.after(() => lab.close())
  const call = (cookie: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object) =>
    lab.app.inject({
      method, url: '/api' + path,
      headers: { cookie, ...(Buffer.isBuffer(payload) ? { 'content-type': 'application/octet-stream' } : {}) },
      payload,
    })
  const person = (username: string) => ({ username, name: username, password: randomBytes(24).toString('hex') + 'aZ8' })
  const owner = cookieFrom(await call('', 'POST', '/setup', person('author')))
  const invite = (await call(owner, 'POST', '/admin/invites', {})).json()
  const editor = cookieFrom(await call('', 'POST', '/invites/' + invite.token + '/accept', person('editor')))
  const editorId = (await call(editor, 'GET', '/auth/get-session')).json().user.id
  const first = (await call(owner, 'POST', '/projects', { name: 'Two approaches' })).json()
  const a = '/projects/' + first.id
  const list = async (who = owner) => (await call(who, 'GET', '/projects')).json()
  const image = Buffer.from([137, 80, 78, 71, 0, 0, 1, 213])
  await call(owner, 'PUT', a + '/files/figure.png', image)
  await call(owner, 'PUT', a + '/files/article.tex', Buffer.from('Saved for A'))
  await call(owner, 'POST', a + '/folders', { path: 'empty' })
  await call(owner, 'PATCH', a, { rootFile: 'article.tex', engine: 'xelatex', spellCheckLanguage: 'en_GB' })
  await call(owner, 'POST', a + '/members', { userId: editorId, role: 'editor' })
  const fork = (src: string, label: string, who = owner) => call(who, 'POST', src + '/drafts', { label })
  assert.equal((await fork(a, 'B', editor)).statusCode, 403)
  assert.equal((await fork(a, 'B', '')).statusCode, 401)
  for (const label of [' ', 'a\nb', 'x'.repeat(61)]) assert.equal((await fork(a, label)).statusCode, 400)
  assert.equal((await fork(a, 'B')).statusCode, 201)
  const drafts = await list()
  const main = drafts.find((p: { id: string }) => p.id === first.id)
  const other = drafts.find((p: { id: string }) => p.id !== first.id)
  assert.equal(main.draft.label, 'A')
  assert.equal(other.draft.label, 'B')
  assert.equal(main.draft.group, other.draft.group)
  assert.equal(other.memberCount, 1)
  const b = '/projects/' + other.id
  assert.equal((await list(editor)).length, 1)
  for (const path of [b, b + '/files/article.tex', '/proof/' + other.id]) {
    assert.equal((await call(editor, 'GET', path)).statusCode, 404)
  }
  const tree = (await call(owner, 'GET', b)).json()
  assert.equal(tree.project.rootFile, 'article.tex')
  assert.equal(tree.project.engine, 'xelatex')
  assert.equal(tree.project.spellCheckLanguage, 'en_GB')
  assert.ok(tree.folders.includes('empty'))
  assert.deepEqual((await call(owner, 'GET', b + '/files/figure.png')).rawPayload, image)
  assert.equal((await call(owner, 'GET', b + '/files/article.tex')).body, 'Saved for A')
  await call(owner, 'PUT', b + '/files/article.tex', Buffer.from('Changed in B'))
  assert.equal((await call(owner, 'GET', a + '/files/article.tex')).body, 'Saved for A')
  const rename = (src: string, label: string, who = owner) => call(who, 'PATCH', src + '/drafts', { label })
  assert.equal((await rename(a, '摘要', editor)).statusCode, 403)
  assert.equal((await rename(a, '摘要')).statusCode, 200)
  assert.equal((await rename(a, 'b')).statusCode, 409)
  assert.equal((await fork(a, ' B ')).statusCode, 409)
  const pair = await Promise.all([fork(b, '方案 C'), fork(a, '方案 C')])
  assert.deepEqual(pair.map(r => r.statusCode).sort(), [201, 409])
  assert.equal((await list()).length, 3)
  assert.equal((await call(owner, 'POST', b + '/members', { userId: editorId, role: 'editor' })).statusCode, 201)
  assert.equal((await list(editor)).length, 2)
  assert.equal((await call(owner, 'POST', b + '/transfer', { userId: editorId })).statusCode, 204)
  assert.equal((await call(editor, 'GET', b)).json().project.draft, undefined)
  assert.equal((await call(owner, 'DELETE', a)).statusCode, 204)
  assert.equal((await call(editor, 'GET', b + '/files/article.tex')).body, 'Changed in B')
  assert.equal((await list()).length, 2)
})
