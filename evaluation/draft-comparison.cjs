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
const concise = original.replace('three circles with a common center', 'three concentric circles')
  .replace('The diameter equals twice the radius.', 'Each diameter is twice its radius.')
  .replace('The shaded', 'The outer circle encloses both smaller ones.\n\nThe shaded')
  .replace('circle}', 'missing}')
const alternate = original.replace('three circles', 'four circles').replace('The inner ring serves as a reference.\n\n', '')
const click = (p, label) => button(p, label).click()
const tab = (p, name) => p.getByRole('tab', { name, exact: true }).click()
const byLabel = (p, name) => p.getByLabel(name, { exact: true })
const account = username => ({ username, password: randomBytes(32).toString('hex') + 'At6' })
async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(220)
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
  let active
  const errors = []
  const session = async (lang = 'zh-TW') => {
    const ctx = await browser.newContext({ locale: lang, viewport: { width: 1440, height: 900 } })
    await ctx.addInitScript(l => localStorage.setItem('coltex:locale', l), lang)
    await ctx.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort())
    const page = await ctx.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror', e => errors.push(e.name))
    return page
  }
  try {
    const p = active = await session()
    assert.ok((await get(p, '/setup')).needsSetup)
    await post(p, '/setup', account('geometry'))
    const { id: a } = await create(p, '圓與弦的幾何觀察')
    await file(p, a, 'main.tex', original)
    const bib = '@book{circle, title={Circles}}\n'
    await file(p, a, 'refs.bib', bib)
    const drafts = '/projects/' + a + '/drafts'
    const { id: b } = await post(p, drafts, { label: '精簡版' })
    const { id: c } = await post(p, drafts, { label: '圖解版' })
    await file(p, b, 'main.tex', concise)
    await file(p, c, 'main.tex', alternate)
    await file(p, c, 'refs.bib', bib + bib)
    const url = base + '/#/project/' + a
    const editor = await session('en')
    const invite = await post(p, '/admin/invites')
    await post(editor, '/invites/' + invite.token + '/accept', account('editor'))
    const userId = (await get(editor, '/auth/get-session')).user.id
    for (const id of [a,b]) await post(p, '/projects/' + id + '/members', { userId, role:'editor' })
    console.log('Synthetic owner, editor and three independent drafts', browser.version())
    await api(editor, 'PUT', '/me/preferences', {theme:'moss'})
    await editor.goto(url + '?versions')
    await click(editor, 'Compare versions')
    await byLabel(editor, 'Compare file').waitFor()
    assert.equal(await button(editor, 'Use paragraph').count(), 0)
    assert.equal(await button(editor, 'Add third version').count(), 0)
    await shot(editor, 'editor1440')
    await editor.setViewportSize({width:320,height:700})
    await shot(editor, 'editor320')
    await button(editor, 'Refresh comparison').waitFor()
    await button(editor.getByRole('dialog'), 'Close').click()
    await editor.setViewportSize({width:1440,height:900})
    await shows(editor, 'common center')
    console.log('Editor sees only shared drafts and has no adoption controls')
    await p.goto(url + '?versions')
    await click(p, '比較版本')
    await byLabel(p, '比較來源 1').selectOption(b)
    await click(p, '加入第三版')
    const first = () => button(p, '採用此段').first()
    await first().waitFor()
    assert.equal(await byLabel(p, '比較來源 2').inputValue(), c)
    const highlighted = await p.getByRole('dialog').locator('section').first().locator('mark').allTextContents()
    assert.match(highlighted.join(''), /three/)
    assert.match(highlighted.join(''), /common center/)
    await inspect(p)
    for (const width of [768,390,320,1440]) {
      await p.setViewportSize({width,height:width < 390 ? 668 : 900})
      await first().waitFor()
      await shot(p, 'compare' + width)
    }
    await first().click()
    await button(p, '確認採用').waitFor()
    await shot(p, 'confirm')
    await click(p, '取消')
    assert.equal(await source(p, a), original)
    await byLabel(p, '比較檔案').selectOption('refs.bib')
    await p.getByText('這類檔案只供比對').first().waitFor()
    assert.equal(await button(p, '採用此段').count(), 0)
    await byLabel(p, '比較檔案').selectOption('main.tex')
    await p.getByText(/含受保護的 LaTeX/).first().waitFor()
    await first().click()
    await file(p, b, 'main.tex', concise + '% updated\n')
    await click(p, '確認採用')
    await p.getByText(/版本已變更。請重新比對/).waitFor()
    assert.equal(await source(p, a), original)
    await click(p, '重新比對')
    console.log('Responsive view, cancellation, bibliography and syntax guards, stale source conflict')
    const adopt = async (name, expected) => {
      await button(p, name).first().click()
      const refresh = p.waitForResponse(r => r.url().endsWith('/drafts/compare') && r.status() === 200)
      await click(p, name === '移除此段' ? '確認移除' : '確認採用')
      await refresh
      await byLabel(p, '比較檔案').waitFor()
      assert.equal(await source(p,a), expected)
    }
    let expected = original.replace('three circles with a common center', 'three concentric circles')
    await adopt('採用此段', expected)
    await shows(editor, 'concentric')
    expected = expected.replace('The shaded', 'The outer circle encloses both smaller ones.\n\nThe shaded')
    await adopt('加入此段', expected)
    expected = expected.replace('The inner ring serves as a reference.\n\n', '')
    await adopt('移除此段', expected)
    assert.equal(await source(p, b), concise + '% updated\n')
    assert.equal(await source(p, c), alternate)
    console.log('Replace, add and remove across B/C, live editor and byte-exact target and source checks')
    await tab(p, '引用檢查')
    await p.getByText('missing', { exact:true }).waitFor()
    await p.getByText('重複的文獻鍵 · 1', { exact:true }).waitFor()
    await shot(p, 'citations')
    const builds = []
    p.on('response', r => { if (r.url().endsWith('/compile') && r.request().method() === 'POST') builds.push(r) })
    await tab(p, 'PDF 與編譯')
    await click(p, '依序編譯全部')
    await until(async () => builds.length === 3 && await p.getByRole('dialog').locator('.pdfViewer canvas').count() >= 3,
      'three PDF previews', 100000)
    for (const [index, id] of [a,b,c].entries()) {
      assert.ok(builds[index].url().endsWith('/' + id + '/compile'))
      const build = await builds[index].json()
      assert.equal(build.status,'success')
      const pdf = await get(p, '/projects/' + id + '/builds/' + build.buildId + '/output.pdf')
      const text = execFileSync('pdftotext', ['-', '-'], {input:pdf}).toString().replace(/\s+/g,' ')
      assert.ok(text.includes(['The diameter equals','Each diameter','four circles'][index]))
      assert.equal(text.includes('inner ring'), index === 1)
    }
    const previews = p.getByRole('dialog').locator('.pdfViewer')
    const heights = await previews.evaluateAll(nodes => nodes.map(node => node.parentElement.clientHeight))
    assert.equal(heights.length, 3)
    assert.ok(heights.every(h => h >= 350), 'PDF viewport heights ' + heights)
    await shot(p, 'pdf')
    const width = await previews.first().evaluate(n => n.parentElement.clientWidth)
    await byLabel(p, 'PDF 縮放').selectOption('200%')
    assert.ok(width > 300)
    await until(async () => (await previews.evaluateAll((nodes, min) =>
      nodes.filter(n => n.parentElement.clientWidth >= min).length, 1.95 * width)) === 3, 'PDF zoom')
    await byLabel(p, 'PDF 縮放').selectOption('100%')
    console.log('Citation gaps, duplicates and three sequential PDF outputs verified by extracted text')
    await tab(p, '引用檢查')
    await tab(p, 'PDF 與編譯')
    assert.equal(await previews.count(), 3)
    await file(p, b, 'main.tex', '\\documentclass{missingexample}\\begin{document}Broken.\\end{document}')
    await click(p, '編譯版本 精簡版')
    await p.getByRole('dialog').getByText('編譯失敗', { exact:true }).waitFor({timeout:95000})
    assert.equal(await previews.count(), 2)
    await file(p, b, 'main.tex', concise + '% updated\n')
    await tab(p, '段落差異')
    await byLabel(p, '比較檔案').waitFor()
    await adopt('採用此段', expected.replace('three concentric circles', 'four circles with a common center'))
    await tab(p, 'PDF 與編譯')
    assert.equal(await previews.count(), 0)
    console.log('PDF viewport heights', heights, 'failed rebuild drops old preview, adoption clears snapshots')
    await tab(p, '段落差異')
    await click(p, '移除第三版')
    await byLabel(p, '比較來源 1').selectOption(c)
    await byLabel(p, '比較檔案').waitFor()
    await shot(p,'pair')
    assert.deepEqual(errors, [])
    console.log('PASS no browser errors')
  } catch (error) {
    if (active) {
      await screenshot(active, 'failure').catch(() => {})
      console.log('Page', (await active.locator('body').innerText().catch(() => '')).slice(-390))
    }
    console.log('Captured browser errors', errors)
    throw error
  } finally { await browser.close() }
}
main().catch(e => { console.error(e.name, e.message.slice(0,500), e.stack.split('\n').find(l => l.includes('draft-comparison.cjs'))); process.exitCode = 1 })
