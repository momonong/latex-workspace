'use strict'
// Offline protocol test, actual binaries, temporary empty homes, synthetic responses.
// No CLI fixture is ever bundled with the connector.
const assert = require('node:assert/strict')
const { mkdtempSync, realpathSync } = require('node:fs')
const { execFile } = require('node:child_process')
const { join } = require('node:path')
const { start } = require('./desktop-cli.cjs')
const entry = '../coltex/apps/web/public/workspace-connector.mjs'

async function simulated(task, signal) {
  const { codexArgs, claudeArgs, parseResult, promptFor } = await import(entry)
  assert.ok(task.text.includes('three circles with a common center'))
  const mock = await start()
  try {
    const home = mkdtempSync('/tmp/lw-provider-')
    const codex = task.tool === 'codex'
    const env = { LANG: 'C.UTF-8', PATH: process.env.PATH, HOME: home,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1',
      ANTHROPIC_BASE_URL: mock.url, ANTHROPIC_AUTH_TOKEN: 'loopback-synthetic-only',
      CODEX_HOME: home, NO_PROXY: '127.0.0.1', HTTPS_PROXY: 'http://127.0.0.1:1' }
    const args = codex ? [
      ...codexArgs.slice(0, -1).filter(v => v !== 'forced_login_method="chatgpt"')
        .map(v => v === 'model_provider="openai"' ? 'model_provider="fixture"' : v)
        .filter((v,i,a) => v !== '-c' || a[i+1] !== '-c'),
      '-c', 'model_providers.fixture={name="Fixture",base_url="'+mock.url+'/v1",wire_api="responses",request_max_retries=0,stream_max_retries=0}',
      '-m', 'gpt-5.4', '-',
    ] : ['--bare', ...claudeArgs]
    const output = await new Promise((resolve,reject) => {
      const child = execFile(codex ? 'codex' : realpathSync(process.env.LW_CLAUDE), args,
        { cwd:home, env, timeout:35000, maxBuffer:2097152, signal }, (err,stdout,stderr) => {
          if (err) {
            if (process.env.LW_FIXTURE_DEBUG === 'yes') console.log('fixture',task.tool,err.code,stderr.slice(-380))
            reject(new Error('fixture CLI failed'))
          } else resolve(stdout)
        })
      child.stdin.on('error',()=>{})
      child.stdin.end(promptFor(task))
    })
    assert.deepEqual(mock.calls, [task.tool])
    const result = parseResult(task.tool, output)
    assert.equal(result.edits[0].before, 'three circles with a common center')
    console.log(task.tool, 'real CLI, one loopback model response')
    return result
  } finally { await mock.close() }
}
module.exports = { simulated }
if (require.main === module) (async () => {
  for (const tool of ['codex','claude']) {
    await simulated({ tool, text:'There are three circles with a common center.', instruction:'Polish.' }, new AbortController().signal)
  }
})().catch(err => { console.error(err.message.slice(0,120)); process.exitCode=1 })
