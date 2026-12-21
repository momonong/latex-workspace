// LaTeX Workspace · synthetic accounts and editions in the disposable test database.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { config } from '../src/config.ts'
import { key } from '../src/proof/editions.ts'
import { cookieFrom, createTestApp } from './helpers.ts'

test('one-time grants stay within their edition and never inherit account privileges', async t => {
  const lab = await createTestApp()
  t.after(() => lab.close())
  const sql = lab.db.$client
  const api = (path: string, cookie = '', payload?: object, origin = config.publicUrl) =>
    lab.app.inject({method: payload ? 'POST' : 'GET', url:'/api'+path, headers:{origin,cookie},payload})
  const account = (name:string) => ({name,email:name+'@example.test',password:'Test-1'+randomBytes(16).toString('hex')})
  const owner = cookieFrom(await api('/setup','',account('owner')))
  const person = account('editor')
  const invite = (await api('/admin/invites',owner,{email:person.email})).json()
  const editor = cookieFrom(await api('/invites/'+invite.token+'/accept','',person))
  const project = (await api('/projects',owner,{name:'Shared version'})).json().id
  const proof = '/proof/'+project
  await api('/projects/'+project+'/members',owner,{email:person.email,role:'editor'})
  assert.equal((await api(proof+'/role',editor)).json().role,'editor')
  async function edition(number:number) {
    const id = key()
    const info = {id, name:'Revision '+number, at:new Date().toISOString(),digest:'public',rootFile:'internal.tex'}
    await sql.query(`INSERT INTO workspace_editions (id,project_id,number,info,blocks,segments,pdf,archive)
      VALUES ($1,$2,$3,$4,'[{"kind":"p","parts":[{"text":"Sample","segment":0}]}]',
      '[{"text":"Sample","doc":"private.doc"}]',$5,$6)`,[id,project,number,info,Buffer.from('PDF '+number),Buffer.from('Private ZIP')])
    return id
  }
  const first = await edition(1)
  const links = proof+'/'+first+'/links'
  const input = {label:'Dr Chen',role:'reviewer',expiresInHours:48}
  assert.equal((await api(links,editor)).statusCode,403)
  assert.equal((await api(links,editor,input)).statusCode,403)
  const separate=(await api('/projects',owner,{name:'Other project'})).json().id
  assert.equal((await api('/proof/'+separate+'/'+first+'/links',owner,input)).statusCode,404)
  assert.equal((await api(links,owner,input,'https://unrelated.invalid')).statusCode,403)
  for(const extra of [{role:'editor'},{expiresInHours:721},{expiresInHours:0},{label:'  '}]) {
    assert.equal((await api(links,owner,{...input,...extra})).statusCode,400)
  }
  const unused=(await api(links,owner,input)).json()
  assert.equal((await api(links+'/'+unused.link.id+'/revoke',owner,{})).statusCode,200)
  assert.equal((await api('/guest/'+unused.link.id+'/claim','',{token:unused.token})).statusCode,403)
  const issued=(await api(links,owner,input)).json()
  const {token,link}=issued
  assert.ok(token.startsWith(link.id+'.'))
  const guest='/guest/'+link.id
  assert.equal((await api(links+'/'+link.id+'/revoke',editor,{})).statusCode,403)
  assert.equal((await api(guest+'/claim','',{token:link.id+'.'+randomBytes(32).toString('base64url')})).statusCode,403)
  assert.equal((await api(guest,owner)).statusCode,403)
  assert.equal((await api(guest+'/claim','',{token},'https://unrelated.invalid')).statusCode,403)
  const claims=await Promise.all([api(guest+'/claim','',{token}),api(guest+'/claim','',{token})])
  assert.deepEqual(claims.map(r=>r.statusCode).sort(),[200,403])
  const ok=claims.find(r=>r.statusCode===200)!
  const cookie=cookieFrom(ok)
  for (const field of ['HttpOnly','SameSite=Strict','Path=/api'+guest,'Max-Age=']) assert.ok(String(ok.headers['set-cookie']).includes(field))
  const emitted=String(ok.headers['set-cookie'])
  assert.equal(emitted.includes('; Secure'),config.publicUrl.startsWith('https:'))
  assert.equal(emitted.startsWith('__Secure-'),config.publicUrl.startsWith('https:'))
  assert.ok(!emitted.includes('Domain='))
  const dbRow = (await sql.query('SELECT token_hash, session_hash FROM workspace_guest_links WHERE id=$1',[link.id])).rows[0]
  assert.equal(dbRow.token_hash,null)
  assert.equal(dbRow.session_hash.length,64)
  assert.ok(!cookie.includes(dbRow.session_hash))
  const listed=(await api(links,owner)).json()[0]
  assert.deepEqual(Object.keys(listed).sort(),['claimedAt','createdAt','expiresAt','id','label','revokedAt','role'])
  assert.ok(listed.claimedAt)
  const second=await edition(2)
  const result=await api(guest,cookie)
  assert.equal(result.headers['cache-control'],'private, no-store')
  assert.equal(result.json().editions.length,1)
  assert.equal(result.json().edition.id,first)
  assert.ok(!result.body.includes(second))
  assert.equal(result.json().name,'Revision 1')
  assert.ok(!result.body.includes('Shared version'))
  assert.doesNotMatch(result.body,/internal\.tex|private\.doc|Private ZIP/)
  assert.equal((await api(guest+'/'+first+'/paper.pdf',cookie)).body,'PDF 1')
  assert.equal((await api(guest+'/'+second+'/paper.pdf',cookie)).statusCode,403)
  assert.equal((await api(guest+'/'+first+'/source.zip',cookie)).statusCode,404)
  assert.equal((await api(proof,cookie)).statusCode,401)
  const notes=guest+'/'+first+'/notes'
  const change={target:{kind:'prose',segment:0,from:0,to:6,quote:'Sample'},replacement:'Example'}
  assert.equal((await api(guest+'/'+second+'/notes',cookie,change)).statusCode,403)
  assert.equal((await api(notes,cookie,change,'https://unrelated.invalid')).statusCode,403)
  await sql.query('UPDATE workspace_guest_links SET writes=60 WHERE id=$1',[link.id])
  assert.equal((await api(notes,cookie,change)).statusCode,429)
  await sql.query("UPDATE workspace_guest_links SET window_at=now()-interval '2 minutes' WHERE id=$1",[link.id])
  const note=(await api(notes,cookie,change)).json()
  assert.equal(note.events[0].actor,'guest:'+link.id)
  assert.equal((await api(notes+'/'+note.id,cookie+'; '+owner,{action:'accept'})).statusCode,403)
  const other=(await api(links,owner,{...input,label:'Another guest'})).json()
  const peer='/guest/'+other.link.id
  const peerCookie=cookieFrom(await api(peer+'/claim','',{token:other.token}))
  const peerNote=peer+'/'+first+'/notes/'+note.id
  assert.equal((await api(peerNote,peerCookie,{action:'withdraw'})).statusCode,403)
  const reply=await api(peerNote,peerCookie,{action:'reply',message:'I agree.'})
  assert.equal(reply.json().events.length,2)
  assert.ok(!reply.body.includes(link.id))
  const ownerReply=await api(proof+'/'+first+'/notes/'+note.id,owner,{action:'reply',message:'Thank you.'})
  const originalId=ownerReply.json().events.at(-1).actor
  assert.ok(originalId && !(await api(guest,cookie)).body.includes(originalId))
  assert.equal((await api(notes+'/'+note.id,cookie,{action:'withdraw'})).json().state,'withdrawn')
  const read=(await api(links,owner,{...input,role:'viewer'})).json()
  const viewer='/guest/'+read.link.id
  const readCookie=cookieFrom(await api(viewer+'/claim','',{token:read.token}))
  const view=(await api(viewer,readCookie)).json()
  assert.deepEqual([view.role,view.blocks,view.notes],['viewer',[],[]])
  assert.equal((await api(viewer+'/'+first+'/notes',readCookie,change)).statusCode,403)
  assert.equal((await api(guest,readCookie)).statusCode,403)
  assert.equal((await api(links+'/'+link.id+'/revoke',owner,{})).statusCode,200)
  assert.equal((await api(guest,cookie)).statusCode,403)
  assert.equal((await api(notes,cookie,change)).statusCode,403)
  assert.equal((await api(guest+'/'+first+'/paper.pdf',cookie)).statusCode,403)
  await sql.query("UPDATE project_members SET trashed_at=now() WHERE project_id=$1 AND role='owner'",[project])
  assert.equal((await api(peer,peerCookie)).statusCode,403)
  await sql.query("UPDATE project_members SET trashed_at=NULL WHERE project_id=$1 AND role='owner'",[project])
  const fresh=(await api(links,owner,input)).json()
  await sql.query("UPDATE workspace_guest_links SET expires_at=now()-interval '1 minute' WHERE edition_id=$1",[first])
  assert.equal((await api(viewer,readCookie)).statusCode,403)
  assert.equal((await api('/guest/'+fresh.link.id+'/claim','',{token:fresh.token})).statusCode,403)
})
