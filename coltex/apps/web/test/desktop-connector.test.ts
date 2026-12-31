import assert from 'node:assert/strict'
import { chmod, lstat, mkdtemp, rename, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { forget, loadConfig, origin, pair, run, checkPlan, runTool, parseResult } from '../public/workspace-connector.mjs'

const config = {
  site: 'https://connector.invalid', tools: ['codex'], token: 't'.repeat(43),
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
}
const task = {
  id: 'ab122233-3333-4444-8888-123456789012', lease: 's'.repeat(43),
  tool: 'codex', instruction: '請修正標點', path: '文稿/main.tex', text: '標題。',
}
const result = { edits: [{ before: '標題。', after: '標題' }], summary: '移除句點' }
const base = 'tasks/' + task.id + '/'
type Handler = (endpoint: string, body: any, signal: AbortSignal) => Response | Promise<Response>

function api(t: TestContext, handler: Handler) {
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    const prefix = config.site + '/api/desktop/'
    assert.ok(url.startsWith(prefix))
    const endpoint = url.slice(prefix.length)
    calls.push(endpoint)
    assert.equal(opts.redirect, 'error')
    assert.equal(opts.credentials, 'omit')
    assert.equal(opts.method, 'POST')
    assert.equal(new Headers(opts.headers).get('Authorization'), endpoint === 'redeem' ? null : 'Bearer ' + config.token)
    assert.ok(opts.signal)
    return handler(endpoint, JSON.parse(String(opts.body)), opts.signal)
  })
  return calls
}

test('accept only bare HTTPS origins or literal HTTP 127.0.0.1', () => {
  assert.equal(origin(config.site + '/'), config.site)
  assert.equal(origin('http://127.0.0.1:3000'), 'http://127.0.0.1:3000')
  for (const site of ['https://user@example.invalid', 'https://x.invalid/path', 'https://x.invalid?x',
    'http://localhost', 'http://127.1', 'http://127.0.0.1.evil.invalid', 'file:///tmp', 'https://x.invalid\\foo'])
    assert.throws(() => origin(site))
})

test('pair privately, never overwrite or follow links, reject unsafe modes', { skip: process.platform === 'win32' }, async t => {
  const home = await mkdtemp(join(process.cwd(), '.connector-test-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const dir = join(home, '.latex-workspace')
  const file = join(dir, 'desktop.json')
  const params = { site: config.site, tools: config.tools, code: 'c'.repeat(43), name: '桌機' }
  const signal = new AbortController().signal
  const calls = api(t, (_, body) => {
    assert.deepEqual(body, { code: params.code, name: params.name, tools: params.tools })
    return Response.json(config)
  })
  await pair(params, signal, home)
  assert.equal((await lstat(dir)).mode & 0o777, 0o700)
  assert.equal((await lstat(file)).mode & 0o777, 0o600)
  assert.deepEqual(await loadConfig(home), config)
  await assert.rejects(pair(params, signal, home))
  assert.deepEqual(calls, ['redeem'])
  await chmod(file, 0o640)
  await assert.rejects(loadConfig(home))
  await chmod(file, 0o600)
  await rename(file, file + '.old')
  await symlink(file + '.old', file)
  await assert.rejects(loadConfig(home))
  await assert.rejects(forget(home))
  await rename(dir, dir + '.old')
  await symlink(dir + '.old', dir)
  await assert.rejects(pair(params, signal, home))
  assert.deepEqual(calls, ['redeem'])
})

test('one task, explicit fields only, no token or lease in provider input', async t => {
  const calls = api(t, (path, body) => {
    if (path === 'claim') {
      assert.deepEqual(body, { tools: config.tools })
      return Response.json({ task: { ...task, command: 'ignored' } })
    }
    assert.deepEqual(body, path.endsWith('finish') ? { lease: task.lease, ...result } : { lease: task.lease })
    return Response.json({ ok: true })
  })
  const execute = async (input: unknown) => {
    const { tool, path, instruction, text } = task
    assert.deepEqual(input, { tool, path, instruction, text })
    return { ...result, debug: 'private' }
  }
  assert.equal(await run(config, { once: true, execute }), 'finished')
  assert.deepEqual(calls, ['claim', base + 'heartbeat', base + 'finish'])
})

test('malformed identifiers never enter a URL and expired devices never claim', async t => {
  const calls = api(t, () => Response.json({ task: { ...task, id: '../other' } }))
  await assert.rejects(run({ ...config, expiresAt: '2000-01-01T00:00:00Z' }, { once: true }))
  await assert.rejects(run(config, { once: true }))
  assert.deepEqual(calls, ['claim'])
})

test('no unsafe inputs to the provider, no private keys or raw errors in finish', async t => {
  let current: unknown
  let finish: unknown
  const marker = '-----BEGIN OPENSSH PRIVATE KEY-----'
  api(t, (endpoint, body) => {
    if (endpoint === 'claim') return Response.json({ task: current })
    if (endpoint.endsWith('finish')) finish = body
    return Response.json({ ok: true })
  })
  let attempts = 0
  for (const patch of [{ tool: 'claude' }, { path: '../main.tex' }, { text: marker },
    { instruction: 'x'.repeat(3001) }, { text: '文'.repeat(32769) }]) {
    current = { ...task, ...patch }
    await run(config, { once: true, execute: () => { attempts++ } })
    assert.deepEqual(finish, { lease: task.lease, error: 'blocked' })
  }
  assert.equal(attempts, 0)
  current = task
  for (const patch of [{ summary: marker }, { edits: [{ before: 'x', after: marker }] },
    { edits: Array(51).fill(result.edits[0]) }, { summary: 'x'.repeat(1001) }]) {
    await run(config, { once: true, execute: () => ({ ...result, ...patch }) })
    assert.deepEqual(finish, { lease: task.lease, error: 'blocked' })
  }
  await run(config, { once: true, execute: () => { throw new Error('private stderr') } })
  assert.deepEqual(finish, { lease: task.lease, error: 'unknown' })
})

for (const status of [403, 409]) test('heartbeat ' + status + ' aborts active tool and suppresses finish', { timeout: 1500 }, async t => {
  let started = false
  const calls = api(t, endpoint => {
    if (endpoint === 'claim') return Response.json({ task })
    return started ? new Response(null, { status }) : Response.json({ ok: true })
  })
  const execute = (_: unknown, signal: AbortSignal) => new Promise(resolve => {
    started = true
    signal.addEventListener('abort', () => resolve(result), { once: true })
  })
  await assert.rejects(run(config, { once: true, execute, heartbeatMs: 5 }))
  assert.deepEqual(calls, ['claim', base + 'heartbeat', base + 'heartbeat'])
})

test('ambiguous finish is never retried', async t => {
  const calls = api(t, endpoint => {
    if (endpoint === 'claim') return Response.json({ task })
    if (endpoint.endsWith('finish')) throw new Error('connection interrupted')
    return Response.json({ ok: true })
  })
  await assert.rejects(run(config, { execute: () => result }))
  assert.deepEqual(calls, ['claim', base + 'heartbeat', base + 'finish'])
})

test('one concurrent claim per tool, local stop interrupts both', { timeout: 1500 }, async t => {
  const controller = new AbortController()
  const started: string[] = []
  const calls = api(t, (endpoint, body) => {
    if (endpoint === 'claim') {
      assert.equal(body.tools.length, 1)
      return Response.json({ task: { ...task, tool: body.tools[0] } })
    }
    return Response.json({ ok: true })
  })
  const execute = (input: typeof task, signal: AbortSignal) => new Promise(resolve => {
    started.push(input.tool)
    signal.addEventListener('abort', () => resolve(result), { once: true })
    if (started.length === 2) controller.abort()
  })
  await assert.rejects(run({ ...config, tools: ['codex', 'claude'] }, { signal: controller.signal, execute }))
  assert.deepEqual(started.sort(), ['claude', 'codex'])
  assert.equal(calls.length, 4)
})

test('lease conflict stays local to a single tool while its peer finishes', { timeout: 1500 }, async t => {
  const controller = new AbortController()
  const peer = 'ab122233-3333-4444-8888-123456789013'
  const calls = api(t, (endpoint, body) => {
    if (endpoint === 'claim') return Response.json({ task: body.tools[0] === 'codex'
      ? task : { ...task, tool: 'claude', id: peer } })
    if (endpoint === base + 'heartbeat') return new Response(null, { status: 409 })
    if (endpoint.endsWith('/finish')) setImmediate(() => controller.abort())
    return Response.json({ ok: true })
  })
  const execute = async () => {
    await new Promise(resolve => setImmediate(resolve))
    return result
  }
  await assert.rejects(run({ ...config, tools: ['codex', 'claude'] }, { signal: controller.signal, execute }))
  assert.deepEqual(calls.filter(endpoint => endpoint.endsWith('/finish')), ['tasks/' + peer + '/finish'])
})

test('expired token aborts work before the next heartbeat without submitting', { timeout: 1500 }, async t => {
  let interrupted = false
  const calls = api(t, endpoint => Response.json(endpoint === 'claim' ? { task } : { ok: true }))
  const execute = (_: unknown, signal: AbortSignal) => new Promise(resolve => {
    signal.addEventListener('abort', () => {
      interrupted = true
      resolve(result)
    }, { once: true })
  })
  await assert.rejects(run({ ...config, expiresAt: new Date(Date.now() + 100).toISOString() }, { once: true, execute }))
  assert.equal(interrupted, true)
  assert.deepEqual(calls, ['claim', base + 'heartbeat'])
})

test('result limit is inclusive and measured in UTF-8 bytes', async t => {
  const finish: unknown[] = []
  api(t, (endpoint, body) => {
    if (endpoint === 'claim') return Response.json({ task: { ...task, text: '文'.repeat(32768) } })
    if (endpoint.endsWith('finish')) finish.push(body)
    return Response.json({ ok: true })
  })
  const edit = (after: string) => ({ summary: '', edits: [{ before: '文', after }] })
  for (const after of ['字', '字a']) await run(config, { once: true, execute: () => edit(after) })
  assert.deepEqual(finish, [{ lease: task.lease, ...edit('字') }, { lease: task.lease, error: 'blocked' }])
})

test('billing safety requires personal subscriptions, headroom and operator confirmation', async () => {
  await assert.rejects(runTool(task, new AbortController().signal), /blocked/)
  const info = (patch: object = {}, type = 'chatgpt') => [
    { id: 3, result: { rateLimits: { planType: 'pro', primary: { usedPercent: 42 }, spendControlReached: false, ...patch } } },
    { id: 2, result: { account: { type, planType: 'pro' } } },
  ].map(v => JSON.stringify(v)).join('\n')
  checkPlan('codex', info())
  assert.throws(() => checkPlan('codex', info({}, 'apiKey')))
  for (const patch of [{ primary: {} }, { planType: 'team' }, { primary: { usedPercent: 80 } },
    { secondary: { usedPercent: 88 } }, { spendControlReached: true }, { rateLimitReachedType: 'usage' }]) {
    assert.throws(() => checkPlan('codex', info(patch)))
  }
  const status = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' }
  checkPlan('claude', JSON.stringify(status))
  for (const patch of [{ authMethod: 'api_key' }, { apiProvider: 'vertex' }, { apiKeySource: 'env' }, { subscriptionType: null }]) {
    assert.throws(() => checkPlan('claude', JSON.stringify({ ...status, ...patch })))
  }
  assert.throws(() => parseResult('codex', '{"type":"turn.failed"}'))
  assert.throws(() => parseResult('claude', '{"type":"result","is_error":true}'))
})

test('local reset only forgets the private credential and never calls the service', async t => {
  const home = await mkdtemp(join(process.cwd(), '.connector-test-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const calls = api(t, () => Response.json(config))
  await pair({ site: config.site, tools: config.tools, code: 'c'.repeat(43), name: 'Desk' }, new AbortController().signal, home)
  await forget(home)
  await assert.rejects(loadConfig(home))
  assert.deepEqual(calls, ['redeem'])
})
