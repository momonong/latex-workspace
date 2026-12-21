// LaTeX Workspace · 2026-12-21. A guest is never a user, a member or a draft collaborator.
import { randomBytes } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { ProjectId, type ProofNote, type ProofView } from '@coltex/shared'
import { config } from '../config.ts'
import type { Deps } from '../deps.ts'
import { requireUser } from '../auth/fastify.ts'
import { ForbiddenError, HttpError, NotFoundError } from '../errors.ts'
import { digest, key } from './editions.ts'
import { actionSchema, addNote, changeNote, identity, noteSchema } from './notes.ts'

const address = new URL(config.publicUrl)
const secure = address.protocol === 'https:'
const local = ['localhost','127.0.0.1','[::1]'].includes(address.hostname)
const cookieName = (id:string) => (secure ? '__Secure-' : '')+'lw-review-'+id
const secret = () => randomBytes(32).toString('base64url')
const unavailable = () => new ForbiddenError('Invitation unavailable')
const linkParams = z.object({id:ProjectId,edition:identity})
const guestParams = z.object({grant:identity})
const targetParams = guestParams.extend({edition:identity})
const fields = `id, label, role, expires_at AS "expiresAt", created_at AS "createdAt",
  claimed_at AS "claimedAt", revoked_at AS "revokedAt"`
const linkBody = z.strictObject({
  label:z.string().trim().min(1).max(60).regex(/^[^\p{Cc}\p{Cf}]+$/u),
  role:z.enum(['viewer','reviewer']), expiresInHours:z.int().min(1).max(720),
})
const liveOwner = `workspace_editions e
  JOIN projects p ON p.id=e.project_id AND NOT p.template_only
  JOIN project_members m ON m.project_id=p.id AND m.user_id=p.owner_id AND m.role='owner' AND m.trashed_at IS NULL
  JOIN "user" u ON u.id=p.owner_id AND NOT coalesce(u.banned,false)`
const liveGrant = `g.edition_id=e.id AND g.issuer=p.owner_id AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp()`

type Grant = {
  id:string; edition:string; label:string; role:'viewer'|'reviewer'; expiresAt:Date
  number:number; info:{at:string; name:string; digest:string}
}

// Separate routes ensure an existing owner session can never elevate an invitation.
export const guestRoutes: FastifyPluginAsyncZod<Deps> = async (app,deps) => {
  const pool = deps.db.$client
  const links = '/proof/:id/:edition/links'
  const guest = '/guest/:grant'
  app.addHook('onRequest',async (req,reply)=>{
    reply.header('Cache-Control','private, no-store')
    if (!secure && !local) throw unavailable()
    if (req.method === 'POST') {
      const origin = req.headers.origin
      const site = req.headers['sec-fetch-site']
      if (!origin || !config.trustedOrigins.includes(origin) || (site && site !== 'same-origin') ||
          !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) throw unavailable()
    }
  })
  async function owner(req:FastifyRequest,{id,edition}:z.infer<typeof linkParams>) {
    const user = requireUser(req)
    await deps.projects.requireAccess(id,user.id,'owner')
    const r = await pool.query('SELECT 1 FROM workspace_editions WHERE id=$1 AND project_id=$2',[edition,id])
    if (!r.rowCount) throw new NotFoundError('Edition unavailable')
    return user.id
  }

  app.get(links,{schema:{params:linkParams}},async req=>{
    await owner(req,req.params)
    return (await pool.query(`SELECT ${fields} FROM workspace_guest_links
      WHERE edition_id=$1 ORDER BY created_at DESC`,[req.params.edition])).rows
  })
  app.post(links,{bodyLimit:2048,schema:{params:linkParams,body:linkBody}},async req=>{
    const issuer = await owner(req,req.params)
    const {label,role,expiresInHours} = req.body
    const id = key()
    const token = id+'.'+secret()
    const {rows} = await pool.query(`INSERT INTO workspace_guest_links
      (id,edition_id,issuer,label,role,expires_at,token_hash)
      SELECT $1,e.id,$3,$4,$5,now()+$6*interval '1 hour',$7 FROM ${liveOwner}
      WHERE e.id=$2 AND p.owner_id=$3 RETURNING ${fields}`,
      [id,req.params.edition,issuer,label,role,expiresInHours,digest(token)])
    if (!rows.length) throw unavailable()
    return {link:rows[0],token}
  })
  app.post(links+'/:grant/revoke',{bodyLimit:1024,schema:{params:linkParams.extend({grant:identity}),body:z.strictObject({})}},async req=>{
    await owner(req,req.params)
    const saved = await pool.query(`UPDATE workspace_guest_links SET revoked_at=coalesce(revoked_at,now()),
      token_hash=NULL,session_hash=NULL WHERE edition_id=$1 AND id=$2`,[req.params.edition,req.params.grant])
    if (!saved.rowCount) throw new NotFoundError('Invitation unavailable')
    return {ok:true}
  })

  // The browser submits the fragment once, explicitly. HTTP requests never contain the secret in the URL.
  app.post(guest+'/claim',{bodyLimit:1024,schema:{params:guestParams,
    body:z.strictObject({token:z.string().regex(/^[a-f0-9]{30}\.[A-Za-z0-9_-]{43}$/)})}},async (req,reply)=>{
    const {grant} = req.params
    const token = req.body.token
    if (!token.startsWith(grant+'.')) throw unavailable()
    const session = secret()
    const {rows} = await pool.query(`UPDATE workspace_guest_links g
      SET session_hash=$3,claimed_at=clock_timestamp(),token_hash=NULL FROM ${liveOwner}
      WHERE g.id=$1 AND g.token_hash=$2 AND g.claimed_at IS NULL AND ${liveGrant}
      RETURNING floor(extract(epoch FROM (g.expires_at-clock_timestamp()))) AS remaining`,
      [grant,digest(token),digest(session)])
    if (!rows.length) throw unavailable()
    const ttl = Math.max(1,Number(rows[0].remaining))
    reply.header('Set-Cookie',`${cookieName(grant)}=${session}; Path=/api/guest/${grant}; Max-Age=${ttl}; HttpOnly; SameSite=Strict${secure?'; Secure':''}`)
    return {ok:true}
  })

  async function session<T>(req:FastifyRequest,params:{grant:string;edition?:string},
                            use:(db:PoolClient,g:Grant)=>Promise<T>) {
    const prefix = cookieName(params.grant)+'='
    const cookie = req.headers.cookie?.split(/;\s*/).find(c=>c.startsWith(prefix))?.slice(prefix.length)
    if (!cookie || !/^[A-Za-z0-9_-]{43}$/.test(cookie)) throw unavailable()
    const db = await pool.connect()
    try {
      await db.query('BEGIN')
      // Serialize revocation with every open request, including replies to someone else's note.
      const write = req.method==='POST'
      const {rows:[g]} = await db.query<Grant>(`SELECT g.id,g.label,g.role,g.expires_at AS "expiresAt",
        e.id AS edition,e.number,e.info FROM workspace_guest_links g,${liveOwner}
        WHERE g.id=$1 AND g.session_hash=$2 AND ${liveGrant}
        FOR ${write?'UPDATE':'SHARE'} OF g`,[params.grant,digest(cookie)])
      if (!g || (params.edition && params.edition!==g.edition) || (write && g.role!=='reviewer')) throw unavailable()
      if (write) {
        const allowed=await db.query(`UPDATE workspace_guest_links SET
          writes=CASE WHEN window_at<now()-interval '1 minute' THEN 1 ELSE writes+1 END,
          window_at=CASE WHEN window_at<now()-interval '1 minute' THEN now() ELSE window_at END
          WHERE id=$1 AND (writes<60 OR window_at<now()-interval '1 minute')`,[g.id])
        if (!allowed.rowCount) throw new HttpError(429,'Please wait before posting again.')
      }
      const result = await use(db,g)
      await db.query('COMMIT')
      return result
    } catch(error) {
      await db.query('ROLLBACK')
      throw error
    } finally {
      db.release()
    }
  }
  const actor = (g:Grant)=>({id:'guest:'+g.id,name:g.label})
  // Names are part of the shared discussion. Account IDs and other invite IDs are not.
  function visible(note:ProofNote,g:Grant) {
    return {...note,events:note.events.map(e=>e.actor===actor(g).id ? e : {
      ...e, actor:(e.actor.startsWith('guest:')?'guest:':'member:')+digest(g.id+':'+e.actor).slice(0,24),
    })}
  }
  app.get(guest,{schema:{params:guestParams}},async req=>session(req,req.params,async(db,g)=>{
    const {at,name,digest}=g.info
    const edition={id:g.edition,number:g.number,at,name,digest}
    const view:ProofView={role:g.role,name,edition,editions:[edition],blocks:[],notes:[]}
    if (g.role==='reviewer') {
      view.blocks=(await db.query('SELECT blocks FROM workspace_editions WHERE id=$1',[g.edition])).rows[0].blocks
      const notes=await db.query('SELECT data FROM workspace_notes WHERE edition_id=$1 ORDER BY created_at',[g.edition])
      view.notes=notes.rows.map(row=>visible(row.data,g))
    }
    return {...view,guest:{label:g.label,expiresAt:g.expiresAt}}
  }))
  app.get(guest+'/:edition/paper.pdf',{schema:{params:targetParams}},async (req,reply)=>{
    const bytes=await session(req,req.params,async(db,g)=>
      (await db.query('SELECT pdf FROM workspace_editions WHERE id=$1',[g.edition])).rows[0].pdf)
    return reply.type('application/pdf').send(bytes)
  })
  app.post(guest+'/:edition/notes',{bodyLimit:65536,schema:{params:targetParams,body:noteSchema}},async req=>
    session(req,req.params,async(db,g)=>visible(await addNote(db,g.edition,actor(g),req.body),g)))
  app.post(guest+'/:edition/notes/:note',{bodyLimit:32768,schema:{params:targetParams.extend({note:identity}),body:actionSchema}},async req=>
    session(req,req.params,async(db,g)=>visible(await changeNote(db,g.edition,actor(g),req.params.note,req.body),g)))
}
