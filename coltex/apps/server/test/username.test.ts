import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { cookieFrom, createTestApp } from './helpers.ts'

const password = randomBytes(24).toString('base64url') + 'aA8'
const origin = 'http://localhost:3000'

describe('username accounts', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>
  let admin: string
  const post = (path: string, payload: Record<string, unknown>, cookie?: string) =>
    t.app.inject({ method: 'POST', url: '/api' + path, headers: { origin, ...(cookie ? { cookie } : {}) }, payload })
  const get = (path: string, cookie: string) => t.app.inject({ url: '/api' + path, headers: { cookie } })
  const invite = async (email?: string) => {
    const created = await post('/admin/invites', { email }, admin)
    assert.equal(created.statusCode, 201)
    return '/invites/' + created.json().token + '/accept'
  }

  before(async () => {
    t = await createTestApp()
  })
  after(async () => {
    await t?.close()
  })

  test('0043 preserves existing identities and resolves invalid and duplicate local parts', async () => {
    const migration = await readFile(new URL('../drizzle/0043_username_accounts.sql', import.meta.url), 'utf8')
    const client = await t.db.$client.connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL search_path TO pg_temp')
      await client.query('CREATE TEMP TABLE "user" (id text PRIMARY KEY, email text UNIQUE NOT NULL)')
      const emails = ['alice@lab.test', 'admin@lab.test', 'admin@example.test', 'name+extra@lab.test', 'member-2@lab.test']
      await client.query('INSERT INTO "user" SELECT ord::text, email FROM unnest($1::text[]) WITH ORDINALITY AS u(email, ord)', [emails])
      await client.query(migration)
      const { rows } = await client.query('SELECT id, username, email FROM "user" ORDER BY id')
      assert.deepEqual(rows.map(r => r.email), emails)
      assert.deepEqual(rows.map(r => r.username), ['alice', 'member-2', 'member-3', 'member-4', 'member-5'])
      await client.query(`INSERT INTO "user"(id,username) VALUES ('6','林'), ('7','bob')`)
      await assert.rejects(client.query(`INSERT INTO "user"(id,username) VALUES ('8','ALICE')`), { code: '23514' })
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
  })

  test('username-only setup, session, immutable login and editable display name', async () => {
    for (const username of ['', 'bad name', '.name', 'bob@example.org', 'x'.repeat(33)]) {
      assert.equal((await post('/setup', { username, password })).statusCode, 400)
    }
    assert.equal((await post('/setup', { username: 'Ada', password: 'short' })).statusCode, 400)
    const created = await post('/setup', { username: 'Ada', password })
    assert.equal(created.statusCode, 200)
    admin = cookieFrom(created)
    const { user } = (await get('/auth/get-session', admin)).json()
    assert.deepEqual([user.username, user.name, user.email, user.role], ['ada', 'Ada', null, 'admin'])
    assert.equal((await post('/auth/update-user', { username: 'other' }, admin)).statusCode, 400)
    assert.equal((await post('/auth/update-user', { name: '管理員' }, admin)).statusCode, 200)
    const login = await post('/auth/sign-in/username', { username: 'ADA', password })
    assert.equal(login.statusCode, 200)
    assert.equal(login.json().user.name, '管理員')
    assert.equal((await post('/auth/is-username-available', { username: 'ada' })).statusCode, 404)
    assert.equal((await post('/setup', { username: 'another', password })).statusCode, 409)
  })

  test('case collisions leave a usable link, and users without email can be found and added by ID', async () => {
    const path = await invite()
    assert.equal((await post(path, { username: 'aDa', password })).statusCode, 409)
    assert.equal((await post(path, { username: '王-2026', email: 'bad', password })).statusCode, 400)
    const joined = await post(path, { username: '王-2026', name: 'Reader', email: '', password })
    assert.equal(joined.statusCode, 200)
    const { user } = joined.json()
    assert.equal(user.email, null)
    assert.equal((await post(path, { username: 'again', password })).statusCode, 410)
    for (const q of ['王', 'Reader']) assert.deepEqual((await get('/users/search?q=' + encodeURIComponent(q), admin)).json(), [])
    const search = await get('/users/search?q=' + encodeURIComponent('王-2026'), admin)
    assert.deepEqual(search.json(), [{ id: user.id, username: '王-2026', name: 'Reader', email: null }])
    const project = (await post('/projects', { name: 'New project' }, admin)).json()
    const members = '/projects/' + project.id + '/members'
    const added = await post(members, { userId: user.id, role: 'reviewer' }, admin)
    assert.equal(added.statusCode, 201)
    assert.equal(added.json().username, '王-2026')
    assert.equal(added.json().email, null)
    assert.equal((await post(members, { userId: user.id, username: 'ada', role: 'editor' }, admin)).statusCode, 400)
    assert.equal((await post(members, { username: 'unknown', role: 'editor' }, admin)).statusCode, 404)
    assert.equal((await post('/auth/sign-in/username', { username: '王-2026', password })).statusCode, 200)
    assert.equal((await get('/admin/invites', admin)).json()[0].usedByUsername, '王-2026')
  })

  test('optional email stays bound on named invitations, and login aliases share the same challenge', async () => {
    const email = 'member@lab.test'
    const path = await invite(email)
    const username = 'Reader_1'
    assert.equal((await post(path, { username, password })).statusCode, 400)
    assert.equal((await post(path, { username, email: email.toUpperCase(), password })).statusCode, 200)
    const emailLogin = await post('/auth/sign-in/email', { email, password })
    assert.equal(emailLogin.statusCode, 200)
    assert.equal(emailLogin.json().user.username, username.toLowerCase())
    const usernameLogin = await post('/auth/sign-in/username', { username, password })
    assert.equal(usernameLogin.json().user.id, emailLogin.json().user.id)
    const wrong = (login: string, body: Record<string, string>) => t.app.inject({
      method: 'POST', url: '/api/auth/sign-in/' + login,
      headers: { 'x-forwarded-for': '203.0.113.34' }, payload: { ...body, password: 'x' },
    })
    assert.equal((await wrong('username', { username })).statusCode, 401)
    assert.equal((await wrong('email', { email })).statusCode, 401)
    assert.equal((await wrong('username', { username: username.toLowerCase() })).json().code, 'SIGN_IN_CHALLENGE')
    assert.equal((await wrong('username', { username: 'unknown' })).statusCode, 401)
  })
})
