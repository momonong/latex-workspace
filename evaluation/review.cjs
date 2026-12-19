'use strict'
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const { lab, get, api, post, reviewText, receipt, until, pause, dir, emails } = require('./lab.cjs')
const { project, enter, shows, radio, button, screenshot, select, flush, suggest, panel } = require('./edit.cjs')
const { build, unzip } = require('./builds.cjs')
async function review({ owner, editor, reviewer, viewer, outsider }) {
  const id = await project(owner, 'Reading synthetic results', ['editor', 'reviewer', 'viewer'])
  const p = '/projects/' + id
  const results = { id, access: {} }
  const access = results.access
  const state = () => get(owner, p + '/review')
  const raw = () => flush(owner, id)
  const checkpoint = () => receipt('review', results)
  for (const [role, ctx] of Object.entries({ owner, editor, reviewer, viewer })) {
    assert.equal((await get(ctx, p)).role, role)
    access[role] = await api(ctx, 'PATCH', p, { engine: 'auto' }, undefined, ['editor', 'owner'].includes(role) ? 200 : 403)
  }
  access.reviewerWrite = await api(reviewer, 'PUT', p + '/files/note.tex', 'test', 'text/plain', 403)
  access.editorWrite = await api(editor, 'PUT', p + '/files/note.tex', 'test', 'text/plain', 204)
  access.editorShare = await api(editor, 'POST', p + '/members', { email: emails.outsider, role: 'viewer' }, undefined, 403)
  access.reviewerTracking = await api(reviewer, 'PUT', p + '/review/track-changes', { everyone: false, users: [] }, undefined, 403)
  access.outsider = {}
  for (const sub of ['', '/files/main.tex', '/download.zip', '/review', '/history']) {
    access.outsider[sub || 'project'] = await api(outsider, 'GET', p + sub, undefined, undefined, 404)
  }
  checkpoint()
  const [a, e, r] = await Promise.all([enter(owner, id), enter(editor, id), enter(reviewer, id, true)])
  try {
    assert.equal(await raw(), reviewText)
    results.visualPreserved = true
    await select(r, 'baseline')
    await button(r, 'Add comment').click()
    await r.getByPlaceholder('Add a comment…').fill('Can we define the baseline?')
    await button(r, 'Comment').click()
    await until(async () => (await state()).threads[0]?.quote === 'baseline', 'quote')
    await panel(a)
    await a.getByPlaceholder('Reply…').fill('Yes, it is the first observation.')
    await button(a, 'Send reply').click()
    await until(async () => (await state()).threads[0]?.messages.length === 2, 'reply')
    await button(a, 'Resolve').click()
    await until(async () => (await state()).threads[0]?.resolved, 'resolved')
    results.discussion = (await state()).threads.map(t => ({ quote: t.quote, names: t.messages.map(m => m.name), resolved: t.resolved?.name }))
    console.log('Discussion', results.discussion)
    checkpoint()
    const changes = await suggest(reviewer, id, r, 'stable', 'reliable')
    await Promise.all([shows(a, 'reliable'), shows(e, 'reliable')])
    results.changes = changes.map(({ name, type, text }) => ({ name, type, text }))
    access.reviewerAccept = await api(reviewer, 'POST', p + '/review/changes/accept', { ids: changes.map(c => c.id) }, undefined, 403)
    const expected = reviewText.replace('stable', 'reliable')
    results.pendingInSource = (await raw()) === expected
    const zipPath = dir + '/pending.zip'
    writeFileSync(zipPath, await get(owner, p + '/download.zip'))
    results.pendingInZip = unzip(zipPath, 'main.tex').toString() === expected
    const { info, url } = await build(owner, id, 'pending')
    assert.equal(info.status, 'success')
    results.pendingInPdf = readFileSync(dir + '/pending.txt', 'utf8').includes('reliable')
    access.outsiderPdf = await api(outsider, 'GET', url + 'output.pdf', undefined, undefined, 404)
    const hist = await post(owner, p + '/history/commit', { message: 'Snapshot while open' })
    results.pendingInHistory = (await get(owner, p + '/history/' + hist.versionId + '/file?path=main.tex')).text === expected
    results.history = hist.versionId
    await radio(a, 'Visual').click()
    await button(a, 'Accept').waitFor()
    await button(a, 'Recompile').click()
    await a.locator('.pdfViewer .textLayer span').filter({ hasText: 'reliable' }).first().waitFor()
    await pause(650)
    results.pendingInBrowserPdf = true
    await screenshot(a, 'pending-owner')
    await screenshot(r, 'pending-reviewer')
    checkpoint()
    const action = async (page, name, original) => {
      await button(page, name).click()
      await until(async () => !(await state()).changes.length, name)
      assert.equal(await raw(), original)
      results[name] = true
      checkpoint()
    }
    await action(r, 'Withdraw', reviewText)
    await shows(r, 'stable')
    await suggest(reviewer, id, r, 'stable', 'robust')
    await panel(e)
    await action(e, 'Reject', reviewText)
    await shows(r, 'stable')
    await suggest(reviewer, id, r, 'stable', 'consistent')
    await action(a, 'Accept', reviewText.replace('stable', 'consistent'))
    await radio(a, 'Code').click()
    await shows(a, 'consistent')
    results.finalExact = (await raw()) === reviewText.replace('stable', 'consistent')
    results.discussionAfter = (await state()).threads[0].quote
    results.finalVersion = (await post(owner, p + '/history/commit', { message: 'Accepted wording' })).versionId
    results.comparison = (await get(owner, p + '/history/' + results.finalVersion + '/compare?from=' + hist.versionId)).changes.map(c => c.path)
    checkpoint()
    console.log(results)
  } catch (err) {
    for (const [name, page] of Object.entries({ a, r, e })) await screenshot(page, 'debug-' + name)
    throw err
  }
}
lab(review)
