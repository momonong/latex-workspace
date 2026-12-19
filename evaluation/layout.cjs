'use strict'
const assert = require('node:assert/strict')
const { lab, reviewText, receipt, pause } = require('./lab.cjs')
const { project, enter, radio, button, content, select, screenshot, replace, flush, shows } = require('./edit.cjs')

const selected = page => page.getByRole('radio', { checked: true }).evaluateAll(els => els.map(el => el.ariaLabel || el.innerText))
const canvas = page => page.locator('.pdfViewer canvas:visible').first()
const dimensions = page => page.evaluate(() => {
  const element = s => document.querySelector(s)
  const width = s => Math.round(element(s).getBoundingClientRect().width)
  const pdf = element('.pdfViewer').parentElement
  const page = [...pdf.querySelectorAll('.page')].find(el => el.offsetTop + el.offsetHeight > pdf.scrollTop + pdf.clientHeight / 2)
  return { editor: width('#editor'), pdf: width('#preview'), top: pdf.scrollTop, page: page?.dataset.pageNumber, overflow: document.documentElement.scrollWidth - window.innerWidth }
})
lab(async ({owner, reviewer, viewer}) => {
  const text = reviewText.replace('\\end{document}', Array.from({length:4}, (_,i) =>
    '\\clearpage\n\\section{Observation ' + (i + 2) + '}\nA second measurement on page ' + (i + 2) + '.\n').join('\n') + '\\end{document}')
  const id = await project(owner, 'Views and positions', ['reviewer', 'viewer'], text)
  const page = await enter(owner, id)
  const record = { id, first: await selected(page) }
  try {
    await canvas(page).waitFor({ timeout: 30000 })
    await page.locator('.pdfViewer .textLayer').first().waitFor()
    record.split = await dimensions(page)
    await select(page, 'baseline')
    const [forward] = await Promise.all([
      page.waitForResponse(r => r.url().includes('/synctex/pdf?')), button(page, 'Go to PDF').click(),
    ])
    record.forward = { line: new URL(forward.url()).searchParams.get('line'), boxes: (await forward.json()).positions.length }
    await page.locator('.coltex-synctex-highlight').first().waitFor({state:'attached'})
    await pause(750)
    const line = page.locator('.pdfViewer .textLayer span').filter({hasText: 'baseline'}).first()
    const [reverse] = await Promise.all([
      page.waitForResponse(r => r.url().includes('/synctex/code?')), line.dblclick(),
    ])
    record.reverse = (await reverse.json()).position
    const target = await page.locator('[role=separator][aria-orientation=vertical]:visible,[data-separator]:visible').last().boundingBox()
    const x = target.x + target.width / 2, y = target.y + target.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - 97, y, {steps:10})
    await page.mouse.up()
    await pause(600)
    record.resized = await dimensions(page)
    await radio(page,'Visual').click()
    await pause(450)
    await replace(page, 'twenty', 'twelve')
    await radio(page, 'PDF only').click()
    await pause(550)
    record.pdfOnly = await dimensions(page)
    await page.locator('.pdfViewer .page[data-page-number="3"]').evaluate(el => { el.parentElement.parentElement.scrollTop = el.offsetTop + 80 })
    await pause(650)
    record.before = await dimensions(page)
    await radio(page, 'Editor only').click()
    await pause(400)
    record.editorOnly = await dimensions(page)
    await shows(page, 'twelve')
    await radio(page, 'Editor & PDF').click()
    await pause(650)
    record.backToSplit = await dimensions(page)
    await radio(page, 'PDF only').click()
    await pause(800)
    record.backToPDF = await dimensions(page)
    await radio(page, 'Editor only').click()
    await page.reload()
    await shows(page, 'twelve')
    record.reloaded = await selected(page)
    await radio(page, 'Editor & PDF').click()
    await canvas(page).waitFor()
    await page.setViewportSize({width:390, height:844})
    await pause(750)
    record.narrow = { choices: await page.getByRole('radio').evaluateAll(els => els.map(el=>el.ariaLabel||el.innerText)), widths: await dimensions(page) }
    await screenshot(page, 'phone-resized')
    const files = button(page, 'Files')
    if (await files.getAttribute('aria-pressed') === 'true') await files.click()
    await pause(450)
    record.narrow.afterClosingFiles = await dimensions(page)
    await screenshot(page, 'phone-editor')
    record.narrow.selectedAfterResize = await selected(page)
    await page.reload()
    await radio(page,'PDF only').waitFor()
    await pause(1450)
    record.narrow.open = await dimensions(page)
    await screenshot(page,'phone-fresh')
    const tryView = async name => {
      try {
        await radio(page, name).click({timeout:2000})
        await pause(650)
        return { selected: await selected(page), ...await dimensions(page) }
      } catch (e) {
        if (e.name !== 'TimeoutError') throw e
        return { inaccessible: true, ...await dimensions(page) }
      }
    }
    record.narrow.pdf = await tryView('PDF only')
    await screenshot(page, 'phone-pdf')
    record.narrow.back = await tryView('Editor only')
    await screenshot(page, 'phone-back')
    record.exact = await flush(owner, id) === text.replace('twenty', 'twelve')
    const v = await enter(viewer, id)
    await select(v, 'baseline')
    await v.keyboard.insertText('ViewerAttempt')
    await pause(700)
    record.viewer = {
      badge: await v.getByText('Read only', {exact:true}).isVisible(),
      localUnchanged: !(await content(v).innerText()).includes('ViewerAttempt'),
      serverUnchanged: (await flush(owner,id)) === text.replace('twenty', 'twelve'),
    }
    const r = await enter(reviewer,id)
    record.reviewerFirst = await selected(r)
    await radio(r,'Visual').click()
    await radio(r,'Editor only').click()
    record.reviewerVisual = await selected(r)
    await pause(450)
    record.exposedCommands = (await content(r).innerText()).match(/\\(?:measure|bibitem|begin|end)\b/g)
    await screenshot(r, 'visual-review')
    receipt('layout', record)
    console.log(record)
    assert.ok(record.exact && record.viewer.serverUnchanged && record.viewer.localUnchanged)
  } catch(err) {
    console.log(record)
    await screenshot(page,'layout-error')
    throw err
  }
})
