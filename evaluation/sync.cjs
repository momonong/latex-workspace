'use strict'
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { lab, reviewText, pause, receipt, dir, get, post, open, api, until } = require('./lab.cjs')
const { project, enter, shows, screenshot, replace, flush, content, suggest } = require('./edit.cjs')
const expected = reviewText.replace('baseline', 'initial').replace('twenty', 'thirty')
  .replace('stable', 'durable').replace('reviewed', 'examined')
const load = key => JSON.parse(readFileSync(dir + '/' + key + '.json', 'utf8'))
async function disconnect({ owner, editor, reviewer, viewer }) {
  const id = await project(owner, 'Two clients online and reconnected', ['editor', 'reviewer', 'viewer'])
  let connected = true
  const sockets = new Set()
  let count = 0
  await editor.routeWebSocket('**/api/collab*', async socket => {
    if (!connected) return socket.close({ code: 1001 })
    count++
    const server = socket.connectToServer()
    sockets.add({ socket, server })
  })
  const [a, e, v] = await Promise.all([enter(owner, id), enter(editor, id), enter(viewer, id)])
  const record = { id, viewerContentEditable: await content(v).getAttribute('contenteditable') }
  try {
    await Promise.all([replace(a, 'baseline', 'initial'), replace(e, 'twenty', 'thirty')])
    await Promise.all([shows(a, 'thirty'), shows(e, 'initial'), shows(v, 'initial'), shows(v, 'thirty')])
    record.realtime = true
    assert.ok(count)
    connected = false
    for (const ws of sockets) await Promise.all([ws.socket.close({code: 1001}), ws.server.close({code: 1001})])
    await e.getByText('Offline · reconnecting').waitFor()
    await replace(e, 'reviewed', 'examined')
    await replace(a, 'stable', 'durable')
    await pause(1100)
    assert.ok(!(await content(a).innerText()).includes('examined'))
    assert.ok(!(await content(e).innerText()).includes('durable'))
    record.confirmedDivergence = true
    await screenshot(e, 'offline')
    connected = true
    const start = Date.now()
    await until(async () => (await content(a).innerText()).includes('examined') &&
      (await content(e).innerText()).includes('durable'), 'reconnect', 35000)
    record.reconnectMs = Date.now() - start
    record.connections = count
    await shows(v, 'examined')
    await pause(3200)
    assert.equal((await get(owner, '/projects/' + id + '/files/main.tex')).toString(), expected)
    record.debouncedDiskExact = true
    const r = await enterReview(reviewer, id)
    const edits = await suggest(reviewer, id, r, 'durable', 'sustained')
    assert.equal(edits.length, 2)
    await shows(e, 'sustained')
    await pause(3500)
    assert.equal((await get(editor, '/projects/' + id + '/files/main.tex')).toString(), expected.replace('durable', 'sustained'))
    record.savedPending = true
    receipt('sync', record)
    console.log(record)
  } catch (err) {
    console.log(record)
    await screenshot(e, 'sync-editor')
    throw err
  }
}
async function enterReview(ctx, id) {
  const page = await open(ctx, id)
  await shows(page, 'durable')
  return page
}
async function afterRestart({owner, editor, reviewer, viewer}) {
  const {id} = load('sync')
  const previous = load('review')
  const p = '/projects/' + id
  const edits = (await get(owner, p + '/review')).changes
  const result = { syncProject: id, reviewProject: previous.id, preserved: edits.map(({name, text, type}) => ({name, text, type})) }
  assert.equal(edits.length, 2)
  const saved = await get(owner, '/projects/' + previous.id + '/review')
  assert.equal(saved.threads[0].quote, 'baseline')
  assert.ok(saved.threads[0].resolved)
  assert.equal(saved.threads[0].messages.length, 2)
  result.commentAndResolution = true
  const history = await get(owner, '/projects/' + previous.id + '/history/' + previous.finalVersion + '/file?path=main.tex')
  assert.equal(history.text, reviewText.replace('stable', 'consistent'))
  result.versionExact = true
  const pages = await Promise.all([owner,editor,reviewer,viewer].map(ctx => open(ctx,id)))
  await Promise.all(pages.map(page => shows(page, 'sustained')))
  assert.equal(await flush(owner, id), expected.replace('durable', 'sustained'))
  result.allFourReopened = true
  await post(owner,p + '/review/changes/reject',{ids:edits.map(c=>c.id)})
  await Promise.all(pages.map(page => shows(page,'durable')))
  assert.equal(await flush(owner,id), expected)
  result.rejectedToExactBaseline = true
  const member = (await get(owner,p + '/members')).find(m => m.role === 'editor')
  await api(owner,'PATCH',p+'/members/'+member.userId,{role:'viewer'},undefined,204)
  result.demotedWrite = await api(editor,'PUT',p+'/files/new.tex','trial','text/plain',403)
  await pause(2600)
  result.demotedDomEditable = await pages[1].locator('.cm-content').first().getAttribute('contenteditable')
  await api(owner,'DELETE',p+'/members/'+member.userId,undefined,undefined,204)
  result.removedRead = await api(editor,'GET',p,undefined,undefined,404)
  receipt('reopened', result)
  console.log(result)
}
lab(process.argv[2] === 'after' ? afterRestart : disconnect)
