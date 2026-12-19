'use strict'
const assert = require('node:assert/strict')
const { get, create, file, share, reviewText, open, pause, until, dir } = require('./lab.cjs')
const radio = (page, name) => page.getByRole('radio', { name, exact: true })
const button = (page, name) => page.getByRole('button', { name, exact: true })
const content = page => page.locator('.cm-content:visible').first()
const shows = (page, text) => until(async () => (await content(page).innerText()).includes(text), 'visible: ' + text)
const screenshot = (page, name) => page.screenshot({ path: dir + '/' + name + '.png' })
async function project(owner, name, roles, text = reviewText) {
  const { id } = await create(owner, name)
  await file(owner, id, 'main.tex', text)
  for (const role of roles) await share(owner, id, role)
  return id
}
async function enter(actor, id, visual = false) {
  const page = await open(actor, id)
  await shows(page, 'baseline')
  if (visual) {
    await radio(page, 'Visual').click()
    await radio(page, 'Editor only').click()
  }
  await page.evaluate(() => document.fonts.ready)
  await pause(450)
  return page
}
async function select(page, text) {
  await shows(page, text)
  const position = () => content(page).evaluate((node, term) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    for (let n; (n = walker.nextNode());) {
      const i = n.data.indexOf(term)
      if (i < 0) continue
      const range = document.createRange()
      range.setStart(n, i)
      range.setEnd(n, i + term.length)
      const r = range.getBoundingClientRect()
      if (r.width) {
        const prefix = document.createRange()
        prefix.selectNodeContents(n.parentElement.closest('.cm-line'))
        prefix.setEnd(n, i)
        // A tracked deletion renders a widget whose text is outside the editable source.
        const fragment = prefix.cloneContents()
        for (const del of fragment.querySelectorAll('.cm-tc-delete')) del.remove()
        return { x: r.left + 1, y: r.top + r.height / 2, prefix: fragment.textContent }
      }
    }
  }, text)
  let prior = await position()
  const xy = await until(async () => {
    await pause(140)
    const next = await position()
    const stable = next && prior && next.x === prior.x && next.y === prior.y
    prior = next
    return stable && next
  }, 'stable selection geometry: ' + text, 4000)
  assert.ok(xy, 'No visible text run for ' + text)
  await page.mouse.click(xy.x, xy.y)
  // A visual-mode line can shift horizontally when it gains focus.
  // These fixtures have no hidden syntax preceding the selected word.
  await page.keyboard.press('Home')
  for (let i = 0; i < xy.prefix.length; i++) await page.keyboard.press('ArrowRight')
  await page.keyboard.down('Shift')
  try {
    for (const ch of text) await page.keyboard.press('ArrowRight')
  } finally {
    await page.keyboard.up('Shift')
  }
  assert.equal(await page.evaluate(() => window.getSelection().toString()), text)
}
async function replace(page, before, after) {
  await select(page, before)
  await page.keyboard.insertText(after)
  await shows(page, after)
}
async function panel(page) {
  const toggle = page.getByRole('navigation', { name: 'Panels' }).getByText('Review', { exact: true })
  if (await toggle.locator('..').getAttribute('aria-pressed') !== 'true') await toggle.click()
}
async function flush(ctx, id) {
  await get(ctx, '/projects/' + id + '/sources')
  return (await get(ctx, '/projects/' + id + '/files/main.tex')).toString()
}
async function suggest(reviewer, id, page, before, after) {
  await replace(page, before, after)
  const state = await until(async () => {
    const s = await get(reviewer, '/projects/' + id + '/review')
    return s.changes.some(c => c.text === after) && s
  }, 'tracked suggestion')
  console.log('Suggested', state.changes.map(c => [c.type, c.name, c.text]))
  return state.changes
}
module.exports = { radio, button, content, shows, screenshot, project, enter, select, replace, panel, flush, suggest }
