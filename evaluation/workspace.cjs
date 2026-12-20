// LaTeX Workspace · 2026-12-20 · Five authenticated lab accounts, synthetic sources only.
// LW_LAB=<private lab directory> node evaluation/workspace.cjs
'use strict'
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { lab, api, get, post, file, source, receipt, reviewText, dir } = require('./lab.cjs')
const { project } = require('./edit.cjs')
const { unzip } = require('./builds.cjs')

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const prose = view => view.blocks.flatMap(block => block.parts)
function select(view, quote) {
  const matches = prose(view).filter(part => Number.isInteger(part.segment) && part.text.includes(quote))
  assert.equal(matches.length, 1, 'Expected one selectable passage for ' + quote)
  const { segment, text } = matches[0]
  const from = text.indexOf(quote)
  return { kind: 'prose', segment, from, to: from + quote.length, quote }
}

function checkPdf(bytes, revised) {
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
  const text = execFileSync('pdftotext', ['-', '-'], { input: bytes }).toString().replace(/\s+/g, ' ')
  assert.ok(text.includes(revised ? 'a stable and practical response' : 'a stable response'))
  assert.ok(text.includes(revised ? 'thirty samples' : 'twenty samples'))
  assert.doesNotMatch(text, /reliable|robust|erratic|provisional|seventy|DraftOnly|NeverProject/)
}

lab(async actors => {
  const { owner, editor, reviewer, viewer, outsider } = actors
  const id = await project(owner, 'Isolated review editions', ['editor', 'reviewer', 'viewer'])
  const draft = '/projects/' + id
  const proof = '/proof/' + id
  const report = { id, passed: false, checks: [], denied: {} }
  const checkpoint = label => {
    report.checks.push(label)
    receipt('workspace', report)
    console.log('Workspace:', label)
  }
  const deny = async (role, method, path, status, body) => {
    const description = [role, method, path, body?.action].filter(Boolean).join(' ')
    const type = typeof body === 'string' ? 'text/plain' : undefined
    try {
      report.denied[description] = await api(actors[role], method, path, body, type, status)
    } catch (cause) {
      throw new Error(description + ' expected HTTP ' + status, { cause })
    }
  }
  const archive = (bytes, label, expected) => {
    const path = join(dir, 'workspace-' + label + '.zip')
    writeFileSync(path, bytes)
    assert.equal(unzip(path, 'main.tex').toString(), expected)
    assert.equal(unzip(path, 'private.txt').toString(), 'NeverProject')
    return hash(bytes)
  }
  const artifacts = async (edition, label, expected) => {
    const url = proof + '/' + edition.id
    const pdf = await get(owner, url + '/paper.pdf')
    const zip = await get(owner, url + '/source.zip')
    checkPdf(pdf, expected !== reviewText)
    assert.equal(hash(pdf), edition.digest)
    writeFileSync(join(dir, 'workspace-' + label + '.pdf'), pdf)
    return { pdf: hash(pdf), zip: archive(zip, label, expected) }
  }

  await file(owner, id, 'private.txt', 'NeverProject')
  for (const role of ['owner', 'editor', 'reviewer', 'viewer']) {
    assert.equal((await get(actors[role], proof + '/role')).role, role)
    const empty = await get(actors[role], proof)
    assert.deepEqual([empty.editions, empty.blocks, empty.notes], [[], [], []])
  }
  for (const role of ['reviewer', 'viewer', 'outsider']) {
    const status = role === 'outsider' ? 404 : 403
    for (const path of ['', '/files/main.tex', '/sources', '/docs/resolve?path=main.tex', '/history', '/download.zip', '/review']) {
      await deny(role, 'GET', draft + path, status)
    }
    await deny(role, 'PUT', draft + '/files/main.tex', status, 'No draft access')
    await deny(role, 'POST', draft + '/copy', status, { name: 'Unauthorized copy' })
    await deny(role, 'POST', draft + '/compile', status, { clean: true })
    await deny(role, 'POST', proof, status, { name: 'Unauthorized edition' })
  }
  await deny('editor', 'POST', proof, 403, { name: 'Editor cannot publish' })
  await deny('outsider', 'GET', proof, 404)
  await deny('outsider', 'GET', proof + '/role', 404)
  await deny('owner', 'PUT', draft + '/review/track-changes', 403, { everyone: true, users: [] })
  assert.equal(await source(owner, id), reviewText)
  checkpoint('Membership and draft permissions')

  const first = await post(owner, proof, { name: 'First reading' })
  assert.equal(first.number, 1)
  const view = await get(reviewer, proof)
  assert.equal(view.edition.id, first.id)
  assert.doesNotMatch(JSON.stringify(view), /NeverProject|private\.txt|main\.tex|Preserve this note|documentclass/)
  assert.ok(prose(view).some(part => part.symbol === 'math'))
  report.first = { ...first, ...await artifacts(view.edition, 'first', reviewText) }
  const firstUrl = proof + '/' + first.id
  for (const role of ['editor', 'reviewer', 'viewer']) {
    assert.equal(hash(await get(actors[role], firstUrl + '/paper.pdf')), report.first.pdf)
  }
  assert.equal(hash(await get(editor, firstUrl + '/source.zip')), report.first.zip)
  for (const role of ['reviewer', 'viewer']) await deny(role, 'GET', firstUrl + '/source.zip', 403)
  for (const path of ['/source.zip', '/paper.pdf']) await deny('outsider', 'GET', firstUrl + path, 404)
  checkpoint('Edition 1 PDF, ZIP and projected text')

  const notes = firstUrl + '/notes'
  const act = (actor, note, action, message) => post(actor, notes + '/' + note.id, { action, message })
  const suggest = (quote, replacement) => post(reviewer, notes, { target: select(view, quote), replacement })
  const comment = { target: select(view, 'baseline'), message: '請說明基準值。' }
  await deny('viewer', 'POST', notes, 403, comment)
  await deny('outsider', 'POST', notes, 404, comment)
  await deny('reviewer', 'POST', notes, 409, { ...comment, target: { ...comment.target, quote: 'wrong' } })
  const thread = await post(reviewer, notes, comment)
  const reply = await act(editor, thread, 'reply', 'The first observation.')
  assert.deepEqual(reply.events.map(e => e.name), ['Lab reviewer', 'Lab editor'])
  assert.deepEqual(reply.events.map(e => e.message), [comment.message, 'The first observation.'])
  assert.equal((await act(owner, thread, 'resolve')).state, 'resolved')
  assert.equal((await act(reviewer, thread, 'reopen')).state, 'open')
  assert.equal((await act(reviewer, thread, 'resolve')).state, 'resolved')
  const rects = [[0.22, 0.24, 0.16, 0.03]]
  const region = { kind: 'region', page: 1, quote: '', rects }
  const box = await post(reviewer, notes, { target: region, message: 'Check the figure.' })
  assert.deepEqual(box.target, region)
  await deny('reviewer', 'POST', notes, 400, { target: region, replacement: 'No automatic region edits' })
  await deny('reviewer', 'POST', notes, 400, { target: { ...region, rects: [[0.9, 0, 0.2, 0.2]] }, message: 'Outside page' })
  const pdfNote = await post(reviewer, notes, {
    target: { kind: 'text', page: 1, quote: 'twenty', rects }, replacement: 'seventy',
  })
  assert.equal(pdfNote.state, 'check')
  await deny('owner', 'POST', notes + '/' + pdfNote.id, 403, { action: 'accept' })
  assert.equal((await act(owner, pdfNote, 'acknowledge')).state, 'resolved')
  assert.equal(await source(owner, id), reviewText)
  checkpoint('Discussion and PDF coordinates require manual disposition')

  const withdrawal = await suggest('stable', 'reliable')
  const conflict = await suggest('stable', 'robust')
  const rejection = await suggest('stable', 'erratic')
  const acceptance = await suggest('twenty', 'thirty')
  const pending = await suggest('baseline', 'provisional')
  for (const role of ['editor', 'reviewer', 'viewer']) {
    for (const action of ['accept', 'reject']) await deny(role, 'POST', notes + '/' + acceptance.id, 403, { action })
  }
  await deny('owner', 'POST', notes + '/' + withdrawal.id, 403, { action: 'withdraw' })
  const reading = await get(viewer, proof)
  assert.deepEqual([reading.blocks, reading.notes], [[], []])
  assert.equal(await source(editor, id), reviewText)
  archive(await get(editor, draft + '/download.zip'), 'draft', reviewText)
  const commit = await post(owner, draft + '/history/commit', { message: 'Open suggestions' })
  const historic = draft + '/history/' + commit.versionId + '/file?path=main.tex'
  assert.equal((await get(editor, historic)).text, reviewText)
  const build = await post(editor, draft + '/compile', { clean: true })
  assert.equal(build.status, 'success')
  const buildPdf = draft + '/builds/' + build.buildId + '/output.pdf'
  checkPdf(await get(editor, buildPdf), false)
  for (const role of ['viewer', 'reviewer', 'outsider']) {
    for (const path of [historic, buildPdf]) await deny(role, 'GET', path, role === 'outsider' ? 404 : 403)
  }
  checkpoint('Pending suggestions excluded from draft, history, ZIP and compiled PDF')

  const edited = reviewText.replace('stable response', 'stable and practical response').replace('% Preserve', '% DraftOnly Preserve')
  await file(editor, id, 'main.tex', edited)
  assert.equal((await act(reviewer, withdrawal, 'withdraw')).state, 'withdrawn')
  assert.equal(await source(owner, id), edited)
  const checked = await act(owner, conflict, 'accept')
  assert.equal(checked.state, 'check')
  assert.equal(checked.events.at(-1).action, 'conflict')
  assert.equal(await source(owner, id), edited)
  assert.equal((await act(owner, rejection, 'reject')).state, 'rejected')
  assert.equal(await source(owner, id), edited)
  const accepted = await act(owner, acceptance, 'accept')
  assert.equal(accepted.state, 'accepted')
  assert.deepEqual(accepted.events.map(e => e.action), ['suggest', 'started', 'accept'])
  await deny('owner', 'POST', notes + '/' + acceptance.id, 403, { action: 'accept' })
  const revised = edited.replace('twenty', 'thirty')
  assert.equal(await source(editor, id), revised)
  assert.equal((await get(owner, historic)).text, reviewText)
  const unchanged = await get(reviewer, proof)
  assert.deepEqual(unchanged.blocks, view.blocks)
  assert.equal(unchanged.notes.find(note => note.id === pending.id).state, 'open')
  assert.deepEqual(unchanged.notes.find(note => note.id === box.id).target, region)
  report.states = Object.fromEntries(unchanged.notes.map(note => [note.id, note.state]))
  assert.equal(hash(await get(reviewer, firstUrl + '/paper.pdf')), report.first.pdf)
  assert.equal(hash(await get(owner, firstUrl + '/source.zip')), report.first.zip)
  checkpoint('Withdrawal, overlap, rejection, exact acceptance, no replay and immutable first edition')

  const second = await post(owner, proof, { name: 'Second reading' })
  assert.equal(second.number, 2)
  assert.notEqual(second.id, first.id)
  const current = await get(reviewer, proof)
  assert.equal(current.edition.id, second.id)
  assert.equal(current.notes.length, 0)
  select(current, 'thirty')
  select(current, 'stable and practical response')
  assert.doesNotMatch(JSON.stringify(current), /DraftOnly|NeverProject|provisional/)
  report.second = { ...second, ...await artifacts(current.edition, 'second', revised) }
  assert.notEqual(report.second.pdf, report.first.pdf)
  assert.notEqual(report.second.zip, report.first.zip)
  for (const role of ['reviewer', 'viewer']) {
    assert.deepEqual((await get(actors[role], proof)).editions.map(e => e.id), [second.id])
    assert.equal(hash(await get(actors[role], proof + '/' + second.id + '/paper.pdf')), report.second.pdf)
    await deny(role, 'GET', proof + '?edition=' + first.id, 404)
    await deny(role, 'GET', firstUrl + '/paper.pdf', 404)
  }
  await deny('reviewer', 'POST', notes, 404, comment)
  await deny('owner', 'POST', proof + '/' + second.id + '/notes/' + pending.id, 404, { action: 'reject' })
  const previous = await get(owner, proof + '?edition=' + first.id)
  assert.deepEqual(previous.editions.map(e => e.id), [second.id, first.id])
  assert.deepEqual(previous.notes, unchanged.notes)
  assert.equal(hash(await get(editor, firstUrl + '/paper.pdf')), report.first.pdf)
  assert.equal(hash(await get(owner, firstUrl + '/source.zip')), report.first.zip)
  assert.equal(await source(owner, id), revised)
  report.passed = true
  checkpoint('Edition 2 published, old discussions and files restricted to authors')
})
