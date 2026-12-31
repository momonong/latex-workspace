'use strict'
// Only a new, isolated local lab. No stored accounts or external requests.
const { chromium } = require('playwright')
const { randomBytes } = require('node:crypto')
const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const { execFileSync } = require('node:child_process')
const { api, get, post, file, source, create, until, base, dir } = require('./lab.cjs')
const { button, shows, screenshot } = require('./edit.cjs')
assert.equal(process.env.COLTEX_URL, base)
assert.equal(process.env.LW_FRESH_LAB, 'yes')
const original = String.raw`\documentclass{article}
% Keep all comments and formatting.
\newcommand{\radius}{r}
\begin{document}
\section{Circles and chords}
The diagram shows three circles with a common center.

We measure the longest chord of each circle.

The diameter equals twice the radius.

The inner ring serves as a reference.

The shaded region lies between two circles.

The radius is $r$. See \cite{circle}.
\end{document}
`
const click = (p, label) => button(p, label).click()
const tab = (p, name) => p.getByRole('tab', { name, exact: true }).click()
const byLabel = (p, name) => p.getByLabel(name, { exact: true })
const account = username => ({ username, password: randomBytes(32).toString('hex') + 'At6' })
async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(220)
  assert.equal(await page.locator('.ol-cm-command-tooltip-content:visible').count(),0,'editor tooltip over '+name)
  await screenshot(page, name)
  const widths = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('[role=dialog], [role=tabpanel]:not([hidden])')]
    .map(n => n.scrollWidth - n.clientWidth))
  assert.ok(widths.every(n => n <= 1), name + ' overflow ' + widths)
}
async function inspect(p) {
  const html = await p.evaluate(() => {
    const root = document.documentElement.cloneNode(true)
    const options = document.querySelectorAll('option')
    root.querySelectorAll('option').forEach((e,i) => e.toggleAttribute('selected', options[i].selected))
    root.querySelectorAll('input').forEach(e => e.toggleAttribute('checked',e.checked))
    root.querySelector('#root')?.remove()
    root.querySelectorAll('script,link:not([rel=stylesheet]),[nonce]').forEach(e => e.remove())
    root.querySelectorAll('a').forEach(e => e.setAttribute('href','#'))
    root.querySelectorAll('link[rel=stylesheet]').forEach(e => e.setAttribute('href','.'+e.getAttribute('href')))
    return '<!doctype html>'+root.outerHTML
  })
  writeFileSync(dir + '/modal.html', html)
}
async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
  const errors = []
  const session = async (lang = 'zh-TW') => {
    const ctx = await browser.newContext({ locale: lang, hasTouch:true, viewport: { width: 1440, height: 900 } })
    await ctx.addInitScript(l => localStorage.setItem('coltex:locale', l), lang)
    await ctx.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort())
    const page = await ctx.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror', e => errors.push(e.name))
    return page
  }
  try {
    const p = await session()
    assert.ok((await get(p, '/setup')).needsSetup)
    await post(p, '/setup', account('geometry'))
    const { id: a } = await create(p, '圓與弦的幾何觀察')
    const documentPath=process.env.LW_ONE_CODEX_TASK==='yes' ? 'main.tex' : 'notes.tex'
    const main=documentPath==='main.tex' ? original : String.raw`\input{notes.tex}`
    await file(p, a, 'main.tex', main)
    if (documentPath!=='main.tex') await file(p,a,documentPath,original)
    const textOf=async id=>(await get(p,'/projects/'+id+'/files/'+documentPath)).toString()
    const bib = '@book{circle, title={Circles}}\n'
    await file(p, a, 'refs.bib', bib)
console.log('Fresh lab', browser.version())
    const url = base + '/#/project/' + a
    const real = process.env.LW_ONE_CODEX_TASK === 'yes'
    const tools = real ? ['codex'] : ['codex','claude']
    const connector = await import('../coltex/apps/web/public/workspace-connector.mjs')
    const desktop = dir + '/desktop'
    require('node:fs').mkdirSync(desktop, {mode:0o700})
    const pkg = await p.request.get(base + '/workspace-connector.mjs')
    assert.match(pkg.headers()['content-type'], /javascript/)
    const binary = await pkg.body()
    assert.ok(binary.equals(require('node:fs').readFileSync('coltex/apps/web/public/workspace-connector.mjs')))
    writeFileSync(desktop + '/connector.mjs',binary)
    const trace = []
    p.on('response',r=>{if(r.url().includes('/api/desktop/') && r.status()>=400) trace.push(r.status())})
    await api(p,'PUT','/me/preferences',{theme:'moss'})
    await p.setViewportSize({width:390,height:844})
    await p.goto(url)
    await button(p,'AI 寫作').tap()
    await button(p,'交給我的電腦').tap()
    await click(p,'配對電腦')
    await button(p,'產生配對碼').waitFor()
    await shot(p,'devices390')
    await p.setViewportSize({width:1440,height:900})
    await shot(p,'devices')
    await byLabel(p,'要配對的工具').selectOption(tools.join(','))
    const codeResponse = p.waitForResponse(r=>r.url() === base + '/api/desktop/pair')
    await click(p,'產生配對碼')
    const {code} = await (await codeResponse).json()
    assert.ok(/^[a-zA-Z0-9_-]{43}$/.test(code))
    try {
      execFileSync(process.execPath,[desktop + '/connector.mjs','pair','--site',base,'--name','書房電腦','--tools',tools.join(',')], {
        env:{HOME:desktop,PATH:process.env.PATH},input:code+'\n',stdio:['pipe','ignore','ignore'],timeout:12000,
      })
    } catch { throw Error('pairing failed') }
    const config = await connector.loadConfig(desktop)
    assert.deepEqual(config.tools,tools)
    await p.getByText(/偵測到新電腦/).first().waitFor({timeout:22000})
    await tab(p,'新增任務')
    console.log('Pairing accepted via downloaded CLI')
    const enter = async tool => p.getByRole('checkbox',{name:tool,exact:true}).check()
    const form = p.locator('#desktop-instruction')
    const agree = p.getByRole('checkbox',{name:/我同意/})
    const send = button(p,'送出任務')
    await p.getByLabel('LaTeX 檔案').selectOption(documentPath)
    await enter('Codex')
    await form.fill('潤飾開頭，保留引文。')
    assert.ok(await send.isDisabled())
    await agree.check()
    await form.fill('潤飾開頭，保留數字與引文。')
    assert.ok(await send.isDisabled())
    await agree.check()
    await send.click()
    await click(p,'取消任務')
    await p.getByText('已取消',{exact:true}).first().waitFor()
    const runOnce = execute => connector.run(config,{once:true,execute})
    assert.equal(await runOnce(), 'idle')
    console.log('Consent invalidated on change, cancellation confirmed')
    await tab(p,'新增任務')
    for (const tool of tools) await enter(tool === 'codex' ? 'Codex' : 'Claude Code')
    const instruction='只把第一段中的 three circles with a common center 改成 three concentric circles，其餘文字完全保留。'
    await form.fill(instruction)
    await p.locator('summary').filter({hasText:'常用指令'}).click()
    await click(p,'儲存目前指令')
    await click(p,'確認不含機密並儲存')
    await p.locator('summary').filter({hasText:'常用指令'}).click()
    await agree.check()
    assert.ok(await send.isEnabled())
    await inspect(p)
    for(const [width,height] of [[1440,900],[834,1194],[1194,834],[320,668],[375,812],[390,844]]){
      await p.setViewportSize({width,height})
      await form.waitFor()
      await p.getByRole('tabpanel').evaluate(el=>el.parentElement.scrollTop=0)
      const bounds=await send.boundingBox()
      assert.ok(bounds && bounds.height>=44 && bounds.y+bounds.height<=height, 'reachable action at '+width)
      await shot(p,'tasks'+width)
    }
    await agree.scrollIntoViewIfNeeded()
    await shot(p,'send390')
    await send.click()
    await button(p,'取消任務').first().waitFor()
    const tasksAPI = '/desktop/projects/'+a+'/tasks'
    const tasks = async () => (await get(p,tasksAPI)).tasks.filter(t=>t.status!=='cancelled')
    assert.equal((await tasks()).length,tools.length)
    console.log('Queue armed',tools.length,real?'Codex subscription':'loopback')
    let attempts=0
    const worker=async (task,signal)=>{
      attempts++
      assert.equal(task.text,original)
      assert.equal(task.instruction,instruction)
      assert.equal(task.path,documentPath)
      assert.deepEqual(Object.keys(task).sort(),['instruction','path','text','tool'])
      if(real){
        assert.equal(attempts,1)
        assert.equal(task.tool,'codex')
        return connector.runTool(task,signal,true)
      }
      return require('./desktop-providers.cjs').simulated(task,signal)
    }
    const outcomes=await Promise.all(tools.map(()=>runOnce(worker)))
    const finished=await tasks()
    console.log('Worker and build results',outcomes,finished.map(t=>[t.tool,t.status,t.build,t.error]))
    assert.equal(attempts,tools.length)
    assert.ok(finished.every(t=>t.status==='completed'&&t.build==='success'&&t.draftId!==a))
    assert.equal(new Set(finished.map(t=>t.draftId)).size,tools.length)
    assert.equal(await textOf(a),original)
    for (const t of finished) {
      const next=original.replace('three circles with a common center', t.tool==='codex'?'three concentric circles':'three circles sharing a center')
      assert.equal(await textOf(t.draftId),next)
      assert.equal((await get(p,'/projects/'+t.draftId+'/files/refs.bib')).toString(),bib)
    }
    assert.equal(await source(p,a),main)
    const notices=(await get(p,'/me/notifications')).notifications.filter(n=>n.kind==='desktop_result')
    assert.ok(notices.every(n=>n.project.id===a))
    assert.equal(notices.length,tools.length)
    await click(p,'重新整理任務')
    const compare=button(p,real?'比較版本':'一起比較')
    await compare.waitFor()
    await shot(p,'history390')
    await p.setViewportSize({width:834,height:1194})
    await shot(p,'history834')
    await click(p.getByRole('dialog'),'關閉')
    await p.goto(url+'?desktop')
    await compare.click()
    await button(p,'採用此段').first().waitFor()
    if(!real) assert.ok(await byLabel(p,'比較來源 2').inputValue())
    assert.equal(await byLabel(p,'比較檔案').inputValue(),documentPath)
    await shot(p,'compare834')
    await p.setViewportSize({width:390,height:844})
    await button(p,'採用此段').first().click()
    await button(p,'確認採用').waitFor()
    assert.equal(await textOf(a),original)
    await shot(p,'confirm390')
    await click(p,'確認採用')
    const next=await until(async()=>{ const now=await textOf(a);return now!==original && now },'manual adoption')
    assert.ok(await Promise.all(finished.map(t=>textOf(t.draftId))).then(all=>all.includes(next)))
    console.log('Independent private drafts, source byte-identical before manual approval, notifications + adoption passed')
    await p.goto(base+'/#/settings/connect-ai')
    await p.getByRole('button',{name:/^撤銷 書房電腦/}).first().click()
    await click(p,'確認撤銷')
    await p.getByText('已撤銷電腦授權。',{exact:true}).first().waitFor()
    await assert.rejects(runOnce())
    const en=await session('en')
    await en.context().addCookies(await p.context().cookies())
    await en.emulateMedia({reducedMotion:'reduce'})
    await en.setViewportSize({width:375,height:760})
    await en.goto(url+'?desktop')
    await en.getByRole('tab',{name:'History'}).waitFor()
    await shot(en,'english375')
    await en.keyboard.press('Escape')
    await en.getByRole('dialog').waitFor({state:'hidden'})
    assert.deepEqual(trace,[])
    assert.deepEqual(errors,[])
    console.log('PASS revoke, English, keyboard and browser errors')
  } finally { await browser.close() }
}
main().catch(e=>{
  console.error(e.name,e.message.replace(/[A-Za-z0-9_-]{36,}/g,'[hidden]').slice(0,300),
    e.stack.split('\n').find(l=>l.includes('desktop-tasks.cjs')))
  process.exitCode=1
})
