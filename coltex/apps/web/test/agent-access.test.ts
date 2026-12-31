import assert from 'node:assert/strict'
import test from 'node:test'
import { validCallback, validGrant, validReturn, type Draft } from '../src/lib/agent-access.ts'

const drafts: Draft[] = [
  { id: 'own', name: 'Geometry', label: 'Notes', role: 'owner' },
  { id: 'shared', name: 'Geometry', label: 'Exercises', role: 'editor' },
]

test('a grant requires explicit drafts, permissions and duration, never invisible projects', () => {
  assert.equal(validGrant(drafts, [], 'read', 1, false), false)
  assert.equal(validGrant(drafts, ['own'], undefined, 30, false), false)
  assert.equal(validGrant(drafts, ['own'], 'edit', undefined, false), false)
  assert.equal(validGrant(drafts, ['own', 'missing'], 'edit', 7, true), false)
  assert.equal(validGrant(drafts, ['own', 'shared'], 'edit', 7, false), true)
  assert.equal(validGrant(drafts, ['shared'], 'suggest', 1, false), true)
  assert.equal(validGrant(drafts, ['own'], 'read', 30, false), true)
  assert.equal(validGrant(drafts, ['own', 'own'], 'read', 30, false), false)
  const many = Array.from({ length: 51 }, (_, i) => ({ ...drafts[0]!, id: String(i) }))
  const ids = many.map(d => d.id)
  assert.equal(validGrant(many, ids, 'read', 1, false), false)
  assert.equal(validGrant(many, ids.slice(0,50), 'read', 1, false), true)
})

test('copies require ownership and template creation requires a write mode', () => {
  assert.equal(validGrant(drafts, ['own', 'shared'], 'fork', 1, false), false)
  assert.equal(validGrant(drafts, ['own'], 'fork', 1, false), true)
  assert.equal(validGrant(drafts, ['own'], 'suggest', 1, true), false)
  assert.equal(validGrant(drafts, ['own'], 'read', 1, true), false)
  assert.equal(validGrant([], [], 'fork', 1, true), true)
  assert.equal(validGrant([], [], 'edit', 7, true), true)
})

test('only exact local callback hosts, non-privileged ports and supported paths are shown', () => {
  for (const uri of ['http://localhost:8777/callback/id-C7_3', 'http://[::1]:1024/callback', 'http://localhost:65535/oauth/callback', 'http://127.0.0.1:3232/callback'])
    assert.equal(validCallback(uri), true, uri)
  for (const uri of [
    'https://localhost:3321/callback', 'http://localhost:1023/callback', 'http://localhost:65536/callback',
    'http://localhost:2222/callback/a/b', 'http://localhost:2222/callback/%2f', 'http://localhost/callback', 'http://localhost:3210/callback?next=other', 'http://127.0.0.1:5555/other',
    'http://localhost@host.invalid:2200/callback', 'http://localhost.invalid:3000/callback', 'http://127.1:3333/callback',
  ]) assert.equal(validCallback(uri), false, uri)
})

test('the completion must match the reviewed callback, the choice and exactly one state', () => {
  const base = 'http://localhost:4300/callback'
  const issuer = 'https://workspace.invalid'
  const issued = '&iss=' + encodeURIComponent(issuer)
  assert.equal(validReturn(base + '?state=s&code=c' + issued, base, true, issuer), true)
  assert.equal(validReturn(base + '?error=access_denied&state=s' + issued, base, false, issuer), true)
  assert.equal(validReturn(base + '?state=s&code=c', base, true, issuer), false)
  assert.equal(validReturn(base + '?state=s&code=c&iss=wrong', base, true, issuer), false)
  for (const uri of [
    'http://localhost:4301/callback?code=c&state=s', 'http://localhost:4300/oauth/callback?code=c&state=s',
    'http://outside.invalid:4300/callback?code=c&state=s', 'javascript:void(0)', base + '?code=c&state=s#fragment',
    base + '?state=s&error=access_denied', base + '?state=s&code=c&code=x', base + '?state=&code=c', base + '?code=c',
  ]) assert.equal(validReturn(uri + issued, base, true, issuer), false, uri)
  assert.equal(validReturn(base + '?code=c&state=s' + issued, base, false, issuer), false)
})
