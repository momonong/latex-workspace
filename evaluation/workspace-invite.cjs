// LaTeX Workspace · local Chromium only. Never persist an invitation, password or invite URL.
'use strict'
const {randomBytes} = require('node:crypto')
const assert = require('node:assert/strict')
const {lab,base,post,get,receipt} = require('./lab.cjs')
const {project,button,enter} = require('./edit.cjs')
let step='start'
lab(async ({owner})=>{
  const errors=[]
  const observe=p=>{
    p.on('response',res=>{if(res.status()>=400)errors.push(res.status())})
    p.on('pageerror',e=>errors.push(e.name))
    p.setDefaultTimeout(15000)
  }
  const username='Colleague'+Date.now()
  const inviteEmail=username.toLowerCase()+'@lab.example.org'
  const admin=await owner.newPage()
  observe(admin)
  step='create a single-use account invitation'
  await admin.goto(base+'/#/admin/invites')
  await admin.locator('#invite-email').fill(inviteEmail)
  assert.equal(await admin.getByText('AI group',{exact:true}).count(),0)
  await button(admin,'Create link').click()
  const link=await admin.locator('span[title*="/#/invite/"]').first().getAttribute('title')
  assert(link?.startsWith(base+'/#/invite/'))
  const guest=await owner.browser().newContext({locale:'en-US'})
  await guest.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort())
  const p=await guest.newPage()
  observe(p)
  step='redeem in separate browser context'
  await p.goto(link)
  await p.locator('#username').fill(username)
  assert(await p.locator('#email').inputValue()===inviteEmail)
  const pw=randomBytes(28).toString('base64url')+'7Zg'
  await p.locator('#password').fill(pw)
  await p.locator('#confirm').fill(pw)
  await button(p,'Create account').click()
  await p.locator('#username').waitFor({state:'hidden'})
  const created=(await get(guest,'/auth/get-session')).user
  assert(created.email===inviteEmail && created.username===username.toLowerCase())
  step='create project and share through default role'
  const id=await project(owner,'Collaborator onboarding',[])
  const a=await enter(owner,id)
  observe(a)
  await button(a,'Share').click()
  const dialog=a.getByRole('dialog')
  await dialog.locator('input').first().fill(username)
  await dialog.getByRole('option').filter({hasText:username.toLowerCase()}).click()
  await dialog.getByText('Can review',{exact:true}).first().waitFor()
  const [res]=await Promise.all([a.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/members')),button(dialog,'Add').click()])
  assert(res.ok())
  assert.equal((await get(guest,'/proof/'+id+'/role')).role,'reviewer')
  step='link opens latest edition and hides draft'
  await owner.grantPermissions(['clipboard-read','clipboard-write'],{origin:base})
  await button(dialog,'Copy member review link').click()
  const shared=await a.evaluate(()=>navigator.clipboard.readText())
  assert(shared===base+'/#/proof/'+id)
  await p.goto(shared)
  await p.getByText('Waiting for a review copy',{exact:true}).waitFor()
  await post(owner,'/proof/'+id,{name:'First edition'})
  await p.locator('.pa-paper').waitFor()
  assert.equal(await p.locator('.cm-content').count(),0)
  step='reviewer submits comment'
  await p.locator('[data-run]').filter({hasText:'baseline'}).first().click()
  await button(p,'Comment').click()
  await p.locator('dialog textarea').fill('Is this the final baseline?')
  await button(p,'Send').click()
  await p.locator('.pw-note').waitFor()
  const note=(await get(owner,'/proof/'+id)).notes[0]
  assert(note.events[0].name===username && !note.replacement)
  step='read localized help'
  await p.goto(base+'/#/help/collaboration')
  await p.getByRole('heading',{name:'Collaboration and review',exact:true}).waitFor()
  assert(!errors.length)
  receipt('workspace-invite',{passed:true,invited:true,default:'reviewer',draftVisible:false,authorSawComment:true,errors})
  console.log('Browser invitation, registration, default review access, clipboard link, waiting state, first comment and help passed')
  await guest.close()
}).catch(e=>{
  console.error('Stage:',step,e.name, String(e.stack).match(/workspace-invite[.]cjs:\d+/)?.[0]??'')
  process.exitCode=1
})
