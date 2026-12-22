// LaTeX Workspace · 2026-12-20. Reviewers never connect to an author Y.Doc.
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { ProjectId, type ProofView } from '@coltex/shared'
import { z } from 'zod'
import type { Deps } from '../deps.ts'
import { requireUser } from '../auth/fastify.ts'
import { ForbiddenError, NotFoundError } from '../errors.ts'
import { editions, publish } from './editions.ts'
import { actionSchema, addNote, changeNote, identity, noteSchema } from './notes.ts'
import { guestRoutes } from './guests.ts'

const params = z.object({id: ProjectId})
const editionParams = params.extend({edition:identity})

export const proofRoutes: FastifyPluginAsyncZod<Deps> = async (app,deps) => {
  await app.register(guestRoutes,deps)
  const {projects,db} = deps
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
    const name = project.draft ? project.name + ' · ' + project.draft.label : project.name
    const view:ProofView = {name,role,editions:list,edition:active,blocks:[],notes:[]}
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

  app.post(base+'/:edition/notes',{schema:{params:editionParams,body:noteSchema}},async req=>{
    const user = requireUser(req)
    const {id,edition} = req.params
    const {role} = await access(id,user.id,edition)
    if (role==='viewer') throw new ForbiddenError('Read only')
    return addNote(sql,edition,user,req.body)
  })

  app.post(base+'/:edition/notes/:note',{schema:{params:editionParams.extend({note:identity}),body:actionSchema}},async req=>{
    const user = requireUser(req)
    const {id,edition,note} = req.params
    const {role,project} = await access(id,user.id,edition)
    if (role==='viewer') throw new ForbiddenError('Read only')
    return changeNote(sql,edition,user,note,req.body,role==='owner'?{deps,project}:undefined)
  })
}
