import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { cookieFrom, createTestApp } from './helpers.ts'
import { config } from '../src/config.ts'
import type { Mode } from '../src/agent/types.ts'

const origin = new URL(config.publicUrl).origin
const resource = origin + '/api/mcp'
const redirect_uri = 'http://127.0.0.1:42312/callback'
const random = () => randomBytes(32).toString('base64url')
const person = (username: string) => ({ username, name: username, password: random() + 'aA9' })

test('native OAuth, explicit draft grants, independent edits, review, expiration and revocation', async t => {
  const lab = await createTestApp()
  t.after(() => lab.close())
  const api = (cookie: string, method: 'GET'|'POST'|'PUT'|'DELETE', path: string, payload?: object) =>
    lab.app.inject({ method, url: '/api' + path, headers: { cookie, origin,
      ...(Buffer.isBuffer(payload) ? { 'content-type': 'application/octet-stream' } : {}) }, payload })
  const owner = cookieFrom(await api('', 'POST', '/setup', person('synthetic')))
  const invite = (await api(owner, 'POST', '/admin/invites', {})).json()
  const editor = cookieFrom(await api('', 'POST', '/invites/' + invite.token + '/accept', person('editor')))
  const editorId = (await api(editor,'GET','/auth/get-session')).json().user.id
  const create = async (name: string) => (await api(owner, 'POST','/projects',{name})).json().id as string
  const a = await create('Geometry'), other = await create('Unrelated')
  const source = '\\documentclass{article}\n\\begin{document}\nThe circle is red.\n\\end{document}'
  await api(owner, 'PUT', '/projects/' + a + '/files/main.tex', Buffer.from(source))
  const file = (project: string) => ({ project, path: 'main.tex' })
  const register = (url: string) => lab.app.inject({ method:'POST', url:'/oauth/register',
    payload:{ client_name:'Synthetic MCP', redirect_uris:[url], token_endpoint_auth_method:'none' } })
  const registration = await register(redirect_uri)
  assert.equal(registration.statusCode, 201)
  const client_id = registration.json().client_id
  const form = (body: Record<string,string>) => lab.app.inject({ method:'POST', url:'/oauth/token',
    payload:new URLSearchParams(body).toString(), headers:{'content-type':'application/x-www-form-urlencoded'} })
  const token = async (user: string, mode: Mode, projects: string[], templates = false, expected = 200, revokePending = false) => {
    const code_verifier = random(), state = random()
    const query = { client_id, redirect_uri, resource, state, response_type:'code', scope:'workspace',
      code_challenge:createHash('sha256').update(code_verifier).digest('base64url'), code_challenge_method:'S256' }
    const auth = (args: typeof query) => lab.app.inject({ method:'GET', url:'/oauth/authorize', query:args })
    if (mode === 'read') {
      assert.equal((await auth({...query, resource:origin + '/elsewhere'})).statusCode,400)
      assert.equal((await auth({...query, code_challenge_method:'plain'})).statusCode,400)
      assert.equal((await auth({...query, redirect_uri:'http://localhost:4321/callback'})).statusCode,400)
    }
    const start = await auth(query)
    assert.equal(start.statusCode,302)
    const path = '/agent/requests/' + start.headers.location!.split('/').pop()
    assert.equal((await api('', 'GET', path)).statusCode,401)
    assert.equal((await api(user, 'GET', path)).statusCode,200)
    assert.equal((await api(user === owner ? editor : owner, 'GET', path)).statusCode,410)
    const body = { allow:true, mode, days:7, projects, templates }
    const decision = await api(user,'POST',path,body)
    assert.equal(decision.statusCode,expected)
    if (expected !== 200) return
    assert.equal((await api(user,'POST',path,body)).statusCode,410)
    const returned = new URL(decision.json().redirectUri).searchParams
    assert.ok(returned.get('state') === state && returned.get('iss') === origin)
    const exchange = { client_id, redirect_uri, code_verifier, resource, code:returned.get('code')!, grant_type:'authorization_code' }
    if (revokePending) {
      const pending = (await api(user, 'GET', '/agent/connections')).json().connections.find((c: {pending:boolean}) => c.pending)
      assert.ok(pending)
      assert.equal(pending.projects.length, projects.length)
      assert.equal((await api(user,'DELETE','/agent/connections/'+pending.id)).statusCode,204)
      assert.equal((await form(exchange)).statusCode,400)
      return
    }
    assert.equal((await form({...exchange, code_verifier:random()})).statusCode,400)
    assert.equal((await form({...exchange, resource:origin})).statusCode,400)
    const response = await form(exchange)
    assert.equal(response.statusCode,200)
    assert.equal((await form(exchange)).statusCode,400)
    return response.json()
  }
  const rpc = (access: string, method: string, params: object = {}) => lab.app.inject({ method:'POST', url:'/api/mcp',
    headers:{ authorization:'Bearer ' + access }, payload:{jsonrpc:'2.0', id:1,method,params} })
  async function call(access: string, name: string, args: object, blocked = false) {
    const response = await rpc(access, 'tools/call', {name,arguments:args})
    assert.equal(response.statusCode,200)
    const { result } = response.json()
    assert.ok(result, name + ' missing response')
    assert.equal(!!result.isError, blocked, name + (result.isError ? ' ' + result.content[0].text : ''))
    if (!blocked) return JSON.parse(result.content[0].text)
  }

  await t.test('discovery, no ambient credentials or non-loopback redirects', async () => {
    const anonymous = await api(owner,'POST','/mcp',{})
    assert.equal(anonymous.statusCode,401)
    assert.match(String(anonymous.headers['www-authenticate']),/oauth-protected-resource/)
    assert.equal((await lab.app.inject('/.well-known/oauth-protected-resource/api/mcp')).json().resource,resource)
    assert.deepEqual((await lab.app.inject('/.well-known/oauth-authorization-server')).json().code_challenge_methods_supported,['S256'])
    for (const bad of ['https://example.org/callback', 'http://127.0.0.1:1234/other', 'http://localhost:8000/callback?q=1'])
      assert.equal((await register(bad)).statusCode,400)
    assert.equal((await lab.app.inject({ method:'POST', url:'/api/mcp', headers:{origin:'https://example.org'},payload:{} })).statusCode,403)
    assert.equal((await lab.app.inject({ method:'PUT', url:'/api/projects/' + a + '/agent-access', headers:{cookie:owner},payload:{editors:true} })).statusCode,403)
  })
  await t.test('consent can be revoked before the client exchanges its code', async () => {
    await token(owner, 'read', [a], false, 200, true)
  })
  await t.test('read-only is enforced at call time and refresh tokens rotate once', async () => {
    const {access_token:key,refresh_token} = await token(owner,'read',[a])
    assert.equal((await rpc(key,'initialize',{protocolVersion:'2025-11-25'})).json().result.serverInfo.name,'latex-workspace')
    const tools = (await rpc(key,'tools/list')).json().result.tools
    assert.ok(!tools.find((t:{name:string}) => t.name === 'edit_file'))
    assert.deepEqual((await call(key,'list_projects',{})).projects.map((p:{id:string}) => p.id),[a])
    assert.equal((await call(key,'read_file', file(a))).text,source)
    await call(key,'list_files',{project:other},true)
    await call(key,'create_draft',{project:a,label:'B'},true)
    await call(key,'list_templates',{},true)
    const refresh = {client_id,resource,grant_type:'refresh_token',refresh_token}
    const rotated = await form(refresh)
    assert.equal(rotated.statusCode,200)
    assert.equal((await rpc(key,'ping')).statusCode,401)
    const next = rotated.json().access_token
    assert.equal((await rpc(next,'ping')).statusCode,200)
    assert.equal((await form(refresh)).statusCode,400)
    assert.equal((await rpc(next,'ping')).statusCode,401)
  })
  await t.test('fork can edit B but cannot touch A, siblings or prior templates', async () => {
    const key = (await token(owner,'fork',[a],true)).access_token
    const {sha256} = await call(key,'read_file',file(a))
    const edit = {sha256,old_text:'red',new_text:'blue'}
    await call(key,'edit_file',{...file(a),...edit},true)
    await call(key,'rename_draft',{project:a,label:'Wrong'},true)
    const b = (await call(key,'create_draft',{project:a,label:'B'})).id
    await call(key,'edit_file',{...file(b),...edit})
    await call(key,'edit_file',{...file(b),...edit},true)
    assert.equal((await call(key,'read_file',file(a))).text,source)
    assert.equal((await call(key,'read_file',file(b))).text,source.replace('red','blue'))
    assert.equal((await call(key,'compare_drafts',{project:a,other:b})).changedFiles,1)
    await call(key,'compare_drafts',{project:b,other},true)
    const snapshot = await call(key,'save_snapshot',{project:b,name:'Blue version'})
    const next = await call(key,'read_file',file(b))
    await call(key,'edit_file',{...file(b),sha256:next.sha256,old_text:'blue',new_text:'yellow'})
    const restored = await call(key,'create_draft',{project:b,label:'Prior',version:snapshot.versionId})
    assert.equal((await call(key,'read_file',file(restored.id))).text,source.replace('red','blue'))
    assert.equal((await call(key,'read_file',file(b))).text,source.replace('red','yellow'))
    const conversion = {project:a,label:'IEEE',target:'ieee-conference'}
    const noTemplates = (await token(owner,'fork',[a])).access_token
    await call(noTemplates,'convert_to_template',conversion,true)
    const converted = await call(key,'convert_to_template',conversion)
    assert.ok(converted.needsReview)
    assert.match((await call(key,'read_file',file(converted.id))).text,/IEEEtran/)
    assert.equal((await call(key,'read_file',file(a))).text,source)
    assert.ok((await call(key,'list_history',{project:b})).versions.length)
    const ieee = await call(key,'create_from_template',{template:'ieee-conference',name:'Conference'})
    assert.match((await call(key,'read_file',file(ieee.id))).text,/IEEEtran/)
    await lab.db.$client.query('UPDATE agent_limits SET creations=30')
    await call(key,'create_draft',{project:a,label:'Daily cap'},true)
    await lab.db.$client.query('UPDATE agent_limits SET creations=4')
    const template = {project:a,label:'Template copy',target:{templateDraft:other}}
    await call(key,'convert_to_template',template,true)
    const privateCopy = await call(key,'convert_to_template',{...template,target:{templateDraft:ieee.id}})
    assert.match((await call(key,'read_file',file(privateCopy.id))).text,/IEEEtran/)
    assert.equal((await call(key,'read_file',file(a))).text,source)
    const conn = (await api(owner,'GET','/agent/connections')).json().connections.find((c:{templates:boolean})=>c.templates)
    assert.equal((await call(key,'list_projects',{})).projects.length,6)
    await api(editor,'DELETE','/agent/connections/' + conn.id)
    assert.equal((await rpc(key,'ping')).statusCode,200)
    await api(owner,'DELETE','/agent/connections/' + conn.id)
    assert.equal((await rpc(key,'ping')).statusCode,401)
  })
  await t.test('suggest does not edit; acceptance is owner-only, exact and one-time', async () => {
    const key = (await token(owner,'suggest',[a])).access_token
    const {sha256} = await call(key,'read_file',file(a))
    const args = {...file(a),sha256,old_text:'red',new_text:'green'}
    await call(key,'edit_file',args,true)
    const propose = (new_text:string) => call(key,'suggest_change',{...args,new_text,reason:'Caption'})
    const valid = await propose('green'), stale = await propose('orange')
    assert.equal((await propose('\\ref{unsafe}')).state,'check')
    assert.equal((await call(key,'read_file',file(a))).text,source)
    const accept = (cookie: string,id:string) => api(cookie,'POST','/agent/suggestions/'+id,{action:'accept'})
    assert.equal((await accept(editor,valid.id)).statusCode,409)
    assert.equal((await accept(owner,valid.id)).json().state,'accepted')
    assert.equal((await accept(owner,valid.id)).statusCode,409)
    assert.equal((await accept(owner,stale.id)).json().state,'check')
    assert.equal((await call(key,'read_file',file(a))).text,source.replace('red','green'))
  })
  await t.test('editor needs owner opt-in and loss of consent, membership or ownership is permanent', async () => {
    const base = '/projects/'+a
    assert.equal((await api(owner,'POST',base+'/members',{userId:editorId,role:'reviewer'})).statusCode,201)
    await token(editor,'read',[a],false,403)
    await api(owner,'DELETE',base+'/members/'+editorId)
    await api(owner,'POST',base+'/members',{userId:editorId,role:'editor'})
    const opt = (editors:boolean) => api(owner,'PUT',base+'/agent-access',{editors})
    await token(editor,'edit',[a],false,403)
    assert.equal((await opt(true)).statusCode,200)
    await token(editor,'fork',[a],false,403)
    const key = (await token(editor,'edit',[a])).access_token
    await call(key,'create_file',{project:a,path:'notes.tex',content:'Test'})
    await call(key,'create_draft',{project:a,label:'C'},true)
    await opt(false)
    await opt(true)
    await call(key,'list_files',{project:a},true)
    const fresh = (await token(editor,'edit',[a])).access_token
    await api(owner,'DELETE',base+'/members/'+editorId)
    await api(owner,'POST',base+'/members',{userId:editorId,role:'editor'})
    await call(fresh,'list_files',{project:a},true)
    const again = (await token(editor,'edit',[a])).access_token
    assert.equal((await api(owner,'POST',base+'/transfer',{userId:editorId})).statusCode,204)
    await call(again,'list_files',{project:a},true)
    await lab.db.$client.query("UPDATE agent_connections SET expires_at=now()-interval '1 second'")
    assert.equal((await rpc(again,'ping')).statusCode,401)
  })
})
