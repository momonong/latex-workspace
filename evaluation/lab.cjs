'use strict'
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { randomBytes } = require('node:crypto')
const { existsSync, mkdirSync, realpathSync, statSync, writeFileSync } = require('node:fs')
const { resolve, sep } = require('node:path')
const base = 'http://127.0.0.1:23690'
assert.ok(process.env.LW_LAB, 'Set LW_LAB to a private output folder outside the repository')
const repo = realpathSync(resolve(__dirname, '..'))
function outsideRepo(path) {
  assert.ok(path !== repo && !path.startsWith(repo + sep), 'Keep browser sessions outside Git')
  return path
}
process.umask(0o077)
const output = outsideRepo(resolve(process.env.LW_LAB))
mkdirSync(output, { recursive: true, mode: 0o700 })
const dir = outsideRepo(realpathSync(output))
assert.equal(statSync(dir).mode & 0o077, 0, 'Use a private directory for temporary browser sessions')
const emails = {}
const roles = ['owner', 'editor', 'reviewer', 'viewer', 'outsider']
for (const role of roles) emails[role] = role + '@lab.example.org'

async function api(context, method, path, data, type, expected) {
  const headers = { origin: base }
  if (type) headers['content-type'] = type
  const res = await context.request.fetch(base + '/api' + path, {
    method, data, headers, timeout: 130000, maxRedirects: 0,
  }).catch(() => { throw new Error(method + ' request failed on the local test server') })
  const status = res.status()
  if (expected) {
    assert.equal(status, expected)
    return status
  }
  if (!res.ok()) throw new Error(method + ' ' + path.replace(/invites\/.+/, 'invites/[redacted]') + ' HTTP ' + status)
  if (status === 204) return
  return res.headers()['content-type']?.includes('application/json') ? res.json() : res.body()
}
const get = (ctx, path) => api(ctx, 'GET', path)
const post = (ctx, path, body = {}) => api(ctx, 'POST', path, body)
const file = (ctx, id, path, data) => api(ctx, 'PUT', '/projects/' + id + '/files/' + path, data, 'application/octet-stream')
const source = async (ctx, id) => (await get(ctx, '/projects/' + id + '/files/main.tex')).toString()
const share = (ctx, id, role) => post(ctx, '/projects/' + id + '/members', { email: emails[role], role })
const create = (ctx, name, template = 'article') => post(ctx, '/projects', { name, template })
const reviewText = String.raw`\documentclass{article}
% Preserve this note,  spaces and \commands.
\newcommand{\measure}[1]{\textit{#1}}
\begin{document}
\section{Results}\label{sec:result}
Our baseline shows a stable response.

We reviewed twenty samples.

See Section~\ref{sec:result} and \cite{key}.
The \measure{index} is $x^2+y^2$.
\begin{thebibliography}{9}
\bibitem{key} Example, Synthetic Methods, 2026.
\end{thebibliography}
\end{document}
`
const pause = ms => new Promise(done => setTimeout(done, ms))
async function until(fn, msg, timeout = 12000) {
  const end = Date.now() + timeout
  do {
    const value = await fn()
    if (value) return value
    await pause(180)
  } while (Date.now() < end)
  throw Error('Timeout: ' + msg)
}
async function open(context, id) {
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  await page.goto(base + '/#/project/' + id)
  await page.locator('.cm-content:visible').first().waitFor({ timeout: 25000 })
  return page
}
async function lab(main) {
  const browser = await chromium.launch()
  const actors = {}
  try {
    const setup = await (await fetch(base + '/api/setup')).json()
    console.log('Chromium', browser.version(), 'initial setup', setup.needsSetup)
    for (const role of roles) {
      const state = resolve(dir, '.' + role + '.json')
      const resume = existsSync(state)
      assert.ok(resume || setup.needsSetup || role !== 'owner', 'Expected fresh test volumes or an existing local owner session')
      const context = await browser.newContext({
        storageState: resume ? state : undefined, locale: 'en-US', viewport: { width: 1680, height: 980 },
      })
      await context.route('**/*', route => {
        const url = new URL(route.request().url())
        return url.origin === base ? route.continue() : route.abort()
      })
      actors[role] = context
      if (!resume) {
        const email = emails[role]
        const path = role === 'owner' ? '/setup' :
          '/invites/' + (await post(actors.owner, '/admin/invites', { email })).token + '/accept'
        await post(context, path, { name: 'Lab ' + role, email, password: randomBytes(24).toString('base64url') + 'aB7' })
        await context.storageState({ path: state })
      }
      const session = await get(context, '/auth/get-session')
      assert.equal(session.user.email, emails[role])
    }
    await main(actors)
  } finally {
    await browser.close()
  }
}
function receipt(name, obj) {
  writeFileSync(resolve(dir, name + '.json'), JSON.stringify(obj, null, 2) + '\n')
}
module.exports = { lab, api, get, post, file, source, share, create, reviewText, open, pause, until, receipt, emails, base, dir }
