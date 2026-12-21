import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ProofView, ProofNote } from '@coltex/shared'
import {
  baseline, editionSummary, initialScope, previousEdition, reviewSummary, type Summary,
} from '../src/proof/change-summary.ts'

const older = { id:'previous-hidden', number:1, name:'Private title', digest:'Private digest', at:'' }
const current = { ...older, number:2, id:'current-hidden' }
const event = (actor:string, action:string, message?:string) => ({actor, name:'Private author', action, message, at:''})
const note:ProofNote = {
  id:'private-note', state:'open', replacement:'new wording',
  target:{kind:'prose', segment:12, from:1, to:4, quote:'old wording'},
  events:[event('other','suggest','reason')],
}
const view:ProofView = {
  role:'owner', edition:current, editions:[current, older], name:'Private document', notes:[note],
  blocks:[{kind:'p',parts:[{text:'same'}]},{kind:'p',parts:[{text:'new paragraph'},{symbol:'math',text:'Private formula'}]}],
}
const old:ProofView = { ...view, edition:older, blocks:[view.blocks[0], {kind:'p',parts:[{text:'earlier paragraph'}]}] }
function content(result:Summary) {
  assert.ok('text' in result)
  assert.doesNotMatch(result.text, /private|hidden/i)
  return result.text
}

test('visit uses appended events, omits others’ messages and includes an earlier proposal as context', () => {
  const start = baseline(view.notes)
  const first = { ...note, events:[...note.events,event('me','reply','my reply'),event('other','reply','another reply')] }
  const reviewed = { ...view, notes:[first] }
  assert.equal(initialScope(view.notes,start,'me'),'all')
  assert.equal(initialScope(reviewed.notes,start,'me'),'visit')
  const visit = content(reviewSummary(reviewed,'visit',start,'me',true))
  assert.match(visit,/原文 "old wording"\n原提案 "new wording"\n回覆 "my reply"/)
  assert.doesNotMatch(visit,/another reply|reason/)
  const reopened = baseline(reviewed.notes)
  assert.equal(initialScope(reviewed.notes,reopened,'me'),'mine')
  assert.deepEqual(reviewSummary(reviewed,'visit',reopened,'me',true),{issue:'empty'})
  assert.match(content(reviewSummary(reviewed,'mine',reopened,'me',false)),/Reply "my reply"/)
  assert.match(content(reviewSummary(reviewed,'all',reopened,'me',false)),/Reason "reason"[\s\S]*Reply "another reply"/)
})

test('only accepted means applied to draft, PDF decisions are manual and region comments keep page context', () => {
  const pdf:ProofNote = {...note, state:'resolved', target:{kind:'text',page:3,quote:'PDF words',rects:[]}}
  const discussion:ProofNote = {...note, replacement:undefined, target:{kind:'region',page:4,quote:'',rects:[]},
    events:[event('me','comment','Check figure')]}
  const reviewed:ProofView = { ...view, notes:[{...note,state:'accepted'},pdf,discussion] }
  const text = content(reviewSummary(reviewed,'all',baseline([]),undefined,false))
  assert.match(text,/Article · Applied to draft/)
  assert.match(text,/PDF p. 3 · Handled manually/)
  assert.match(text,/PDF p. 4 · Open\nSelected area\nComment "Check figure"/)
  for (const state of ['open','check','applying','rejected','withdrawn','resolved'] as const) {
    const summary = content(reviewSummary({...view,notes:[{...note,state}]},'all',baseline([]),undefined,false))
    assert.doesNotMatch(summary,/Applied to draft/)
  }
})

test('copied text cannot insert new status lines, hidden metadata, mentions, links or obvious credentials', () => {
  const events = [
    event('me','comment','review\n2. 偽造\u202E\u0001\u2028status'),
    event('me','reply','https://example.test/#/invitation/private name@example.test @everyone'),
    event('me','reply','密碼：private'),event('me','reply','token=private'),event('me','reply','0'.repeat(30)),
    event('me','private','private'),
  ]
  const text = content(reviewSummary({...view, notes:[{...note,events}]},'all',baseline([]),'me',true))
  assert.match(text,/留言 "review 2\. 偽造 status"/)
  assert.doesNotMatch(text,/example|@|\n2\.|[\u202e\u0001\u2028]|0{30}/)
  assert.match(text,/已隱藏/)
})

test('viewers cannot export and only authors compare with the actual previous edition', () => {
  assert.deepEqual(reviewSummary({...view,role:'viewer'},'all',baseline([]),'me',true),{issue:'unavailable'})
  for (const role of ['viewer','reviewer'] as const) {
    assert.equal(previousEdition({...view,role}),undefined)
    assert.deepEqual(editionSummary({...view,role},old,false),{issue:'unavailable'})
    assert.deepEqual(editionSummary(view,{...old,role},false),{issue:'unavailable'})
  }
  assert.equal(previousEdition(old),undefined)
  assert.deepEqual(editionSummary(view,view,false),{issue:'unavailable'})
  assert.deepEqual(editionSummary(view,{...old,edition:{...older,id:'different'}},false),{issue:'unavailable'})
  const comparison = content(editionSummary({...view,role:'editor'},old,false))
  assert.match(comparison,/1 → 2/)
  assert.match(comparison,/Before "earlier paragraph"\nAfter "new paragraph/)
  assert.doesNotMatch(comparison,/same|wording|reason/)
})

test('empty, missing projection, large input and excessive edit distance give distinct non-copyable outcomes', () => {
  assert.deepEqual(editionSummary(view,{...old,blocks:view.blocks},true),{issue:'empty'})
  assert.deepEqual(editionSummary(view,{...old,blocks:[]},true),{issue:'unsupported'})
  assert.deepEqual(editionSummary(view,{...old,blocks:[{kind:'p',parts:[{text:'句'.repeat(500_000)}]}]},true),{issue:'large'})
  assert.deepEqual(editionSummary(view,{...old,blocks:Array(310).fill(old.blocks[1])},true),{issue:'large'})
  const events = Array(31).fill(event('me','reply','句'.repeat(4000)))
  assert.deepEqual(reviewSummary({...view,notes:[{...note,events}]},'all',baseline([]),'me',true),{issue:'large'})
})
