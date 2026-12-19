'use strict'
const assert = require('node:assert/strict')
const { lab, get, post, reviewText, receipt, until, pause } = require('./lab.cjs')
const { project, enter, button, select, replace, panel, suggest, flush, screenshot } = require('./edit.cjs')

lab(async ({owner, reviewer}) => {
  const id = await project(owner, 'Comment anchors and LaTeX', ['reviewer'])
  const [a, r] = await Promise.all([enter(owner, id), enter(reviewer, id, true)])
  const state = () => get(owner, '/projects/' + id + '/review')
  const quote = async () => {
    const t = (await state()).threads[0]
    return t && { line: t.line, quote: t.quote, messages: t.messages.length }
  }
  await select(r, 'baseline')
  await button(r, 'Add comment').click()
  await r.getByPlaceholder('Add a comment…').fill('Please define this term.')
  await button(r, 'Comment').click()
  await until(async () => (await quote())?.quote === 'baseline', 'comment')
  const record = { initial: await quote() }
  await select(a, 'Our')
  await a.keyboard.press('ArrowLeft')
  await a.keyboard.press('Enter')
  await until(async () => (await quote())?.line === 7, 'shifted anchor')
  record.shifted = await quote()
  await replace(a, 'baseline', 'control')
  await until(async () => (await flush(owner,id)).includes('Our control'), 'rewritten phrase')
  record.replaced = await quote()
  await panel(a)
  await pause(600)
  await screenshot(a,'anchor-changed')
  receipt('anchors',record)
  console.log(record)
  // A word inside the visible, custom LaTeX command in Visual mode.
  const changes = await suggest(reviewer, id, r, 'measure', 'metric')
  const actual = await flush(owner,id)
  record.customMacro = {
    pendingCount: changes.length,
    callChanged: actual.includes('\\metric{index}'),
    originalDefinitionRemains: actual.includes('\\newcommand{\\measure}'),
  }
  const pending = await post(owner, '/projects/' + id + '/compile', { clean: true })
  record.pendingBuild = { status: pending.status, errors: pending.diagnostics.filter(d => d.level === 'error').map(d => d.message) }
  await button(r, 'Withdraw').click()
  await until(async () => !(await state()).changes.length, 'withdraw command change')
  assert.equal(await flush(owner,id), reviewText.replace('Our baseline', '\nOur control'))
  record.withdrawExact = true
  record.restoredBuild = (await post(owner, '/projects/' + id + '/compile', { clean: true })).status
  receipt('anchors',record)
  console.log(record)
})
