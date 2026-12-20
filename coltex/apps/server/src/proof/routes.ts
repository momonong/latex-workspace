// LaTeX Workspace · 2026-12-20. Reviewers never connect to an author Y.Doc.
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { ProjectId, type ProofNote, type ProofEvent, type ProofView } from '@coltex/shared'
import { z } from 'zod'
import type { Deps } from '../deps.ts'
import { requireUser } from '../auth/fastify.ts'
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../errors.ts'
import { capture, editions, key, publish } from './editions.ts'
import { matchChange, propose, type Segment } from './text.ts'

const params = z.object({id: ProjectId})
const identity = z.string().regex(/^[a-f0-9]{30}$/)
const editionParams = params.extend({edition:identity})
const message = z.string().trim().min(1).max(4000)
const quote = z.string().max(4000)
const unit = z.number().min(0).max(1)
const target = z.union([
  z.object({kind:z.literal('prose'), segment:z.int().min(0), from:z.int().min(0),to:z.int().positive(), quote}),
  z.object({kind:z.enum(['text','region']), page:z.int().positive(), quote,
    rects:z.array(z.tuple([unit,unit,unit,unit]).refine(([x,y,w,h])=> w>0 && h>0 && x+w<=1.00001 && y+h<=1.00001)).min(1).max(100)}),
])
const noteSchema = z.object({target,message:message.optional(),replacement:z.string().min(1).max(4000).optional()})
const actionSchema = z.object({action:z.enum(['reply','resolve','reopen','withdraw','accept','reject','acknowledge']),message:message.optional()})

export const proofRoutes: FastifyPluginAsyncZod<Deps> = async (app,deps) => {
  const {projects,db,collab,history} = deps
  const sql = db.$client
  const base = '/proof/:id'
  app.addHook('onRequest',async (_req,reply) => { reply.header('Cache-Control','private, no-store') })

  async function access(id:string,userId:string,edition?:string) {
    const {project,role} = await projects.requireMembership(id,userId)
    const author = role === 'owner' || role === 'editor'
    const list = await editions(deps,id,author)
    const active = edition ? list.find(e=>e.id===edition) : list[0]
    if (edition && !active) throw new NotFoundError('Edition unavailable')
    return {project,role,author,list,active}
  }
  // Minimal routing resource. A reader has no access to project file names or the source tree.
  app.get(base+'/role',{schema:{params}},async req=>{
    const { role } = await projects.requireMembership(req.params.id,requireUser(req).id)
    return {role}
  })
  app.get(base,{schema:{params,querystring:z.object({edition:identity.optional()})}},async (req):Promise<ProofView>=>{
    const {project,role,list,active} = await access(req.params.id,requireUser(req).id,req.query.edition)
    const view:ProofView = {name:project.name,role,editions:list,edition:active,blocks:[],notes:[]}
    if (!active || role === 'viewer') return view
    view.blocks = (await sql.query('SELECT blocks FROM workspace_editions WHERE id=$1',[active.id])).rows[0].blocks
    view.notes = (await sql.query('SELECT data FROM workspace_notes WHERE edition_id=$1 ORDER BY created_at',[active.id]))
      .rows.map(row=>row.data)
    return view
  })
  app.post(base,{schema:{params,body:z.object({name:z.string().trim().min(1).max(100)})}},async req=>{
    const user = requireUser(req)
    const {project} = await projects.requireAccess(req.params.id,user.id,'owner')
    return publish(deps,project,user.id,req.body.name)
  })
  app.get(base+'/:edition/:artifact',{schema:{params:editionParams.extend({artifact:z.enum(['paper.pdf','source.zip'])})}},async(req,reply)=>{
    const {id,edition,artifact} = req.params
    const {author} = await access(id,requireUser(req).id,edition)
    const pdf = artifact==='paper.pdf'
    if (!pdf && !author) throw new ForbiddenError('Authors only')
    const {rows} = await sql.query(pdf?'SELECT pdf AS bytes FROM workspace_editions WHERE id=$1':
      'SELECT archive AS bytes FROM workspace_editions WHERE id=$1',[edition])
    if (!pdf) reply.header('Content-Disposition','attachment; filename="source.zip"')
    return reply.type(pdf?'application/pdf':'application/zip').send(rows[0].bytes)
  })

  async function runs(edition:string):Promise<Segment[]> {
    return (await sql.query('SELECT segments FROM workspace_editions WHERE id=$1',[edition])).rows[0].segments
  }
  app.post(base+'/:edition/notes',{schema:{params:editionParams,body:noteSchema}},async req=>{
    const user = requireUser(req)
    const {id,edition} = req.params
    const {role} = await access(id,user.id,edition)
    if (role==='viewer') throw new ForbiddenError('Read only')
    const {target:t,message,replacement} = req.body
    if (replacement !== undefined && (!replacement.trim() || replacement===t.quote || t.kind==='region'))
      throw new BadRequestError('Invalid replacement')
    if (!replacement && !message) throw new BadRequestError('Enter a comment')
    if (t.kind==='prose' && !propose(await runs(edition),t.segment,t.from,t.to,t.quote))
      throw new ConflictError('Select text within a single passage')
    if (t.kind==='text' && !t.quote.trim()) throw new BadRequestError('Select text')
    const note:ProofNote = {id:key(),target:t,replacement,state:replacement && t.kind!=='prose'?'check':'open',
      events:[{actor:user.id,name:user.name,at:new Date().toISOString(),action:replacement?'suggest':'comment',message}]}
    await sql.query('INSERT INTO workspace_notes(id,edition_id,data) VALUES ($1,$2,$3)',[note.id,edition,note])
    return note
  })

  app.post(base+'/:edition/notes/:note',{schema:{params:editionParams.extend({note:identity}),body:actionSchema}},async req=>{
    const user = requireUser(req)
    const {id,edition,note} = req.params
    const {role,project} = await access(id,user.id,edition)
    if (role==='viewer') throw new ForbiddenError('Read only')
    const {action,message} = req.body
    const {rows} = await sql.query('SELECT data FROM workspace_notes WHERE edition_id=$1 AND id=$2',[edition,note])
    if (!rows.length) throw new NotFoundError('Note unavailable')
    let current:ProofNote = rows[0].data
    const event = (action:string):ProofEvent => ({actor:user.id,name:user.name,action,at:new Date().toISOString(),message})
    // Compare the whole previous record so even simultaneous replies never replace each other.
    async function record(state:ProofNote['state'],verb:string=action) {
      const next:ProofNote = {...current,state,events:[...current.events,event(verb)]}
      const saved = await sql.query('UPDATE workspace_notes SET data=$1 WHERE id=$2 AND edition_id=$3 AND data=$4::jsonb',
        [next,note,edition,current])
      if (!saved.rowCount) throw new ConflictError('Another person just updated this note. Refresh it.')
      current = next
      return next
    }
    const owner = role==='owner'
    const mine = current.events[0].actor===user.id
    if (action==='reply' && message && current.state!=='applying') return record(current.state)
    if (!current.replacement && (owner||mine)) {
      if (action==='resolve' && current.state==='open') return record('resolved')
      if (action==='reopen' && current.state==='resolved') return record('open')
    }
    if (current.replacement && ['open','check'].includes(current.state)) {
      if (action==='withdraw' && mine) return record('withdrawn')
      if (action==='reject' && owner) return record('rejected')
      // Manual disposition never writes. This includes all PDF and ambiguous suggestions.
      if (action==='acknowledge' && owner && current.state==='check') return record('resolved')
      const t = current.target
      if (owner && action==='accept' && t.kind==='prose' && current.state==='open') {
        const replacement = current.replacement
        const old = await runs(edition)
        const original = propose(old,t.segment,t.from,t.to,t.quote)
        if (!original || !collab.patchProse || old.filter(s=>s.doc===original.doc && s.text===original.text).length!==1)
          return record('check','conflict')
        const now = await capture(deps,project,false)
        const file = [...now.tex.values()].find(s=>s.doc===original.doc)
        const patch = file && matchChange(original,replacement,file.text,now.segments)
        if (!patch || !file) return record('check','conflict')
        // A durable intent precludes replay after a crash. A second click cannot re-apply it.
        await record('applying','started')
        try {
          await history.commit(id,user.id,'Before suggestion '+note)
          const changed = await collab.patchProse(id,original.doc,user.id,file.text,patch.at,patch.end,replacement)
          if (!changed) return record('check','conflict')
          await history.commit(id,user.id,'Applied suggestion '+note)
        } catch (error) {
          await record('check','interrupted')
          throw error
        }
        return record('accepted')
      }
    }
    throw new ForbiddenError('Action unavailable')
  })
}
