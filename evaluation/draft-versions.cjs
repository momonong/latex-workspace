// Synthetic accounts and project only. Requires a disposable fresh local lab.
'use strict'
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const assert = require('node:assert/strict')
const { lab, base, api, get, post, source, share, reviewText, receipt, pause, dir } = require('./lab.cjs')
const { project, enter, button, replace, shows, screenshot } = require('./edit.cjs')
const checks = []
const check = description => { checks.push(description); console.log(description) }
const click = (p, label) => button(p, label).click()
const byLabel = (p, name) => p.getByLabel(name, {exact: true})
const route = p => new URL(p.url()).hash.split('?')[0].split('/').at(-1)
const fault = []
const watch = p => { p.setDefaultTimeout(15000); p.on('pageerror', e => fault.push(e.name)) }
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

async function compile(page, ctx, id, expected, absent) {
  const begin = Date.now()
  const response = page.waitForResponse(r =>
    r.url() === base + '/api/projects/' + id + '/compile' && r.request().method() === 'POST', {timeout: 95000})
  await click(page, 'Recompile')
  const build = await (await response).json()
  assert.ok(build.outputFiles.includes('output.pdf'))
  const path = '/projects/' + id + '/builds/' + build.buildId + '/output.pdf'
  const pdf = await get(ctx, path)
  assert.equal(pdf.subarray(0,5).toString(), '%PDF-')
  const text = execFileSync('pdftotext', ['-', '-'], {input:pdf}).toString().replace(/\s+/g,' ')
  assert.ok(text.includes(expected) && !text.includes(absent))
  return { path, result: { sha256:sha(pdf), contains:expected, excludes:absent, ms:Date.now() - begin } }
}

lab(async ({owner, editor, reviewer, viewer, outsider}) => {
  const name = 'Signal analysis'
  const a = await project(owner, name, ['editor','reviewer','viewer'])
  const edition = await post(owner, '/proof/' + a, {name:'Original reading copy'})
  const original = (await get(owner, '/proof/' + a)).edition
  assert.ok(original && edition)
  const first = await enter(owner, a, true)
  watch(first)
  let online = true
  let connection
  await editor.routeWebSocket('**/api/collab*', socket => {
    if (!online) return socket.close({code:1001})
    connection = { socket, server:socket.connectToServer() }
  })
  const collaborator = await enter(editor, a, true)
  watch(collaborator)
  await replace(collaborator, 'twenty', 'forty')
  await shows(first, 'forty')
  await click(first, 'Versions')
  await click(first, 'New version')
  assert.equal(await byLabel(first,'New version name').inputValue(),'B')
  await screenshot(first, 'versions-create')
  await click(first, 'Create and switch')
  await button(first, 'Current version B').waitFor()
  const b = route(first)
  assert.notEqual(b,a)
  await shows(first, 'forty')
  const saved = reviewText.replace('twenty','forty')
  assert.equal(await source(owner,b), saved)
  assert.equal(await source(owner,a), saved)
  assert.equal((await get(owner,'/proof/' + b)).editions.length, 0)
  assert.equal((await get(owner,'/proof/' + a)).edition.id, original.id)
  check('B includes a live collaborator edit, exact TeX, no copied review edition')
  for (const actor of [editor, reviewer, viewer, outsider]) {
    assert.equal((await get(actor,'/projects')).some(p => p.id === b),false)
    for (const url of ['/projects/' + b, '/proof/' + b]) await api(actor,'GET',url,undefined,undefined,404)
  }
  await click(collaborator,'Versions')
  await collaborator.getByText('Only the owner can create versions.',{exact:false}).waitFor()
  assert.equal(await button(collaborator,'New version').count(),0)
  assert.equal(await button(collaborator,'Switch to “B”').count(),0)
  check('Private sibling hidden from other accounts and the editor panel')

  await replace(first, 'stable', 'steady')
  const other = owner.waitForEvent('page')
  await byLabel(first,'Open “A” in a new tab').click()
  const second = await other
  watch(second)
  await shows(second,'stable')
  await replace(second,'stable','rapid')
  await shows(collaborator,'rapid')
  await shows(first,'steady')
  assert.equal(route(second),a)
  assert.equal(route(first),b)
  const pdfA = await compile(second,owner,a,'rapid response','steady response')
  const pdfB = await compile(first,owner,b,'steady response','rapid response')
  assert.notEqual(pdfA.result.sha256,pdfB.result.sha256)
  assert.equal(await source(owner,a), saved.replace('stable','rapid'))
  assert.equal(await source(owner,b), saved.replace('stable','steady'))
  await api(editor,'GET',pdfB.path,undefined,undefined,404)
  assert.equal(sha(await get(owner,'/proof/' + a + '/' + original.id + '/paper.pdf')),original.digest)
  check('Two editor tabs and actual PDFs have different texts, original proof unchanged')

  await click(first, 'Switch to “A”')
  await button(first,'Current version A').waitFor()
  await shows(first,'rapid')
  await click(first, 'Switch to “B”')
  await shows(first,'steady')
  await click(first,'Rename current version')
  await first.getByRole('textbox',{name:'Rename current version'}).fill('a')
  await click(first,'Save')
  await first.getByText(/Name taken/).waitFor()
  await first.getByRole('textbox',{name:'Rename current version'}).fill('B · 短版')
  await click(first,'Save')
  await button(first,'Current version B · 短版').waitFor()
  await first.reload()
  await shows(first,'steady')
  assert.ok((await first.title()).includes('B · 短版'))
  await click(first,'Versions')
  await button(first,'Switch to “A”').waitFor()
  await screenshot(first,'versions-desktop')
  check('Round trip A/B, duplicate conflict, Unicode rename and browser reload')

  await share(owner,b,'editor')
  await click(collaborator, 'Versions')
  await click(collaborator, 'Versions')
  await click(collaborator,'Switch to “B · 短版”')
  await shows(collaborator,'steady')
  assert.equal(await button(collaborator,'Rename current version').count(),0)
  online = false
  try {
    const {socket, server} = connection
    await Promise.all([socket.close({code:1001}),server.close({code:1001})])
    await collaborator.getByText('Offline · reconnecting').waitFor()
    assert.ok(await button(collaborator,'Switch to “A”').isDisabled())
    await replace(collaborator,'forty','fifty')
    await shows(first,'forty')
  } finally {
    online = true
  }
  await shows(first,'fifty')
  await click(collaborator, 'Switch to “A”')
  await shows(collaborator,'rapid')
  await shows(collaborator,'forty')
  check('Explicit editor share, offline switch lock, unsent text reaches B only after reconnect')

  await first.getByRole('link',{name:'Back to workspace'}).click()
  const picker = byLabel(first,'Select version · ' + name)
  await picker.waitFor()
  assert.equal(await picker.inputValue(),b)
  assert.equal(await first.locator('.lw-project-title').count(),1)
  await picker.selectOption(a)
  assert.equal(await first.locator('.lw-project-title').getAttribute('href'),'#/project/' + a)
  await byLabel(first,'Grid view').click()
  await picker.selectOption(b)
  const card = first.locator('article a[href="#/project/' + b + '"]')
  await card.waitFor()
  await card.click()
  await shows(first,'steady')
  check('One library entry, remembered version, list and grid switch to correct document')

  await api(owner,'PUT','/me/preferences',{theme:'moss'})
  await first.evaluate(() => localStorage.setItem('coltex:locale','zh-TW'))
  await first.setViewportSize({width:1280,height:800})
  await first.reload()
  await click(first,'版本')
  await button(first,'切換至「A」').waitFor()
  await first.locator('html.dark').waitFor()
  await pause(350)
  await screenshot(first,'versions-zh')
  const panel = await first.locator('aside[aria-label="專案版本"]').boundingBox()
  await first.screenshot({path:dir + '/versions-panel.png',clip:{x:0,y:panel.y,width:panel.x + panel.width,height:365}})
  for (const width of [390,320]) {
    await first.setViewportSize({width,height:820})
    await first.waitForFunction(() => document.querySelector('.author-rail')?.getBoundingClientRect().width === innerWidth)
    await pause(200)
    if (await button(first,'版本').getAttribute('aria-pressed') !== 'true') await click(first,'版本')
    await button(first,'切換至「A」').waitFor()
    await pause(300)
    await first.locator('aside[aria-label="專案版本"]').waitFor()
    await screenshot(first,'versions-zh-' + width)
    assert.ok(await first.evaluate(() => [...document.querySelectorAll('html,.author-rail,.author-title,.author-workspace>header,aside[aria-label="專案版本"]')]
      .every(el=>el.scrollWidth<=el.clientWidth+1)))
    assert.ok(await first.evaluate(() => {
      const controls = [...document.querySelectorAll('.author-workspace>header :is(a,button),.author-title>span')]
        .map(node=>node.getBoundingClientRect()).filter(rect=>rect.width)
      return controls.length >= 7 && controls.every((r,i) => !i || r.left >= controls[i-1].right)
    }), 'No overlaps in ' + width + 'px header')
    assert.ok(await first.locator('.author-rail button').evaluateAll(els=>els.length===7 && els.every(el=>el.offsetWidth>=44)))
  }
  await click(first,'切換至「A」')
  await button(first,'目前版本 A').waitFor()
  await shows(first,'rapid')
  assert.equal(await button(first,'版本').getAttribute('aria-pressed'),'false')
  assert.deepEqual(fault,[])
  check('Traditional Chinese dark theme, 390 and 320 px, switch returns to mobile editor')
  receipt('draft-versions',{passed:true,browser:owner.browser().version(),checks,pdf:{A:pdfA.result,B:pdfB.result},pageErrors:fault.length})
}).catch(err => {
  console.error('Last complete check:',checks.at(-1) ?? 'setup')
  console.error(err.message.slice(0,520), err.stack?.split('\n').find(l=>l.includes('draft-versions.cjs')))
  process.exitCode=1
})
