'use strict'
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { lab, reviewText, pause, receipt, dir, get, until } = require('./lab.cjs')
const { project, enter, shows, screenshot, replace, content } = require('./edit.cjs')
const expected = reviewText.replace('baseline', 'initial').replace('twenty', 'thirty')
  .replace('stable', 'durable').replace('reviewed', 'examined')
const load = key => JSON.parse(readFileSync(dir + '/' + key + '.json', 'utf8'))
async function disconnect({ owner, editor }) {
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
  const [a, e] = await Promise.all([enter(owner, id), enter(editor, id)])
  const record = { id }
  try {
    await Promise.all([replace(a, 'baseline', 'initial'), replace(e, 'twenty', 'thirty')])
    await Promise.all([shows(a, 'thirty'), shows(e, 'initial')])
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
    await pause(3200)
    assert.equal((await get(owner, '/projects/' + id + '/files/main.tex')).toString(), expected)
    record.debouncedDiskExact = true
    receipt('workspace-sync',record)
    console.log(record)
  } catch(error) {
    await screenshot(e,'ws-sync-failure')
    throw error
  }
}
lab(process.argv[2] === 'restore' ? async ({owner,editor})=>{
  const record=load('workspace-sync')
  const {id}=record
  const res=await get(owner,'/projects/'+id+'/files/main.tex')
  assert.equal(res.toString(),expected)
  const e=await require('./lab.cjs').open(editor,id)
  await shows(e,'durable')
  await shows(e,'examined')
  const review=await get(owner,'/proof/'+load('workspace-ui').id)
  assert.deepEqual(review.notes.map(n=>n.state),['accepted','resolved','open','check'])
  receipt('workspace-sync',{...record,restored:true})
  console.log('Restart OK: durable draft, review states and editor')
}:disconnect)
