'use strict'
const assert = require('node:assert/strict')
const { lab, get, post, receipt, reviewText, until, pause } = require('./lab.cjs')
const { project, enter, shows, screenshot, select, flush, suggest, panel, button } = require('./edit.cjs')

lab(async ({ owner, reviewer, editor }) => {
  const id = await project(owner, 'Overlapping author and reviewer edits', ['editor', 'reviewer'])
  const p = '/projects/' + id
  const state = () => get(owner, p + '/review')
  const [e, r] = await Promise.all([enter(editor, id), enter(reviewer, id, true)])
  const baseline = await post(owner, p + '/history/commit', { message: 'Author original' })
  await screenshot(r, 'before-proposal')
  await suggest(reviewer, id, r, 'stable', 'statistically significant')
  await shows(e, 'statistically significant')
  const version = await post(owner, p + '/history/commit', { message: 'Review in progress' })
  await select(e, 'statistically significant')
  await e.keyboard.press('ArrowLeft')
  for (let n = 0; n < 'statistically '.length; n++) await e.keyboard.press('ArrowRight')
  await e.keyboard.insertText('and practically ')
  const expected = 'statistically and practically significant'
  await until(async () => (await flush(editor, id)).includes(expected), 'editor insertion')
  await pause(500)
  await panel(r)
  await panel(e)
  await pause(750)
  const before = await state()
  const summarize = s => s.changes.map(({type, text, name}) => ({type, text, name}))
  const result = {
    id, expected,
    afterEditor: summarize(before),
    beforeWithdraw: (await flush(owner, id)).split('\n')[5],
  }
  assert.ok(result.beforeWithdraw.includes(expected))
  await screenshot(e, 'overlap-editor')
  await screenshot(r, 'overlap-reviewer')
  const withdraw = button(r, 'Withdraw')
  result.withdrawControls = await withdraw.count()
  if (result.withdrawControls === 1) {
    await withdraw.click()
    await until(async () => !(await state()).changes.length, 'withdrawal processed')
    await pause(550)
    result.afterWithdraw = (await flush(owner, id)).split('\n')[5]
    result.remaining = summarize(await state())
    result.editorTextRetained = result.afterWithdraw.includes('and practically ')
    await screenshot(e, 'overlap-after')
  }
  receipt('conflict', result)
  console.log('Overlap', result)
  await Promise.all([e.close(), r.close()])
  await post(owner, p + '/history/' + version.versionId + '/restore')
  result.restoredText = (await flush(owner, id)).split('\n')[5]
  result.restoredChanges = summarize(await state())
  result.versionHadTrackedText = result.restoredText.includes('statistically significant')
  await post(owner, p + '/history/' + baseline.versionId + '/restore')
  result.originalRestored = (await flush(owner, id)) === reviewText
  receipt('conflict', result)
  console.log('Restore', result.restoredText, result.restoredChanges, result.originalRestored)
  assert.ok(result.originalRestored)
  if (!result.editorTextRetained || !result.restoredChanges.length) process.exitCode = 1
})
