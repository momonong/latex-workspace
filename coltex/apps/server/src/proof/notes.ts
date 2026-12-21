// LaTeX Workspace · 2026-12-21. One set of validation and conflict rules for all review actors.
import type { Pool, PoolClient } from 'pg'
import type { ProjectMeta, ProofNote, ProofEvent } from '@coltex/shared'
import { z } from 'zod'
import type { Deps } from '../deps.ts'
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../errors.ts'
import { capture, key } from './editions.ts'
import { matchChange, propose, type Segment } from './text.ts'

type Actor = {id:string;name:string}
type Sql = Pool | PoolClient
export const identity = z.string().regex(/^[a-f0-9]{30}$/)
const message = z.string().trim().min(1).max(4000)
const quote = z.string().max(4000)
const unit = z.number().min(0).max(1)
const target = z.union([
  z.object({kind:z.literal('prose'), segment:z.int().min(0), from:z.int().min(0),to:z.int().positive(), quote}),
  z.object({kind:z.enum(['text','region']), page:z.int().positive(), quote,
    rects:z.array(z.tuple([unit,unit,unit,unit]).refine(([x,y,w,h])=> w>0 && h>0 && x+w<=1.00001 && y+h<=1.00001)).min(1).max(100)}),
])
export const noteSchema = z.object({target,message:message.optional(),replacement:z.string().min(1).max(4000).optional()})
export const actionSchema = z.object({action:z.enum(['reply','resolve','reopen','withdraw','accept','reject','acknowledge']),message:message.optional()})

async function runs(sql:Sql,edition:string):Promise<Segment[]> {
  return (await sql.query('SELECT segments FROM workspace_editions WHERE id=$1',[edition])).rows[0].segments
}

export async function addNote(sql:Sql,edition:string,user:Actor,body:z.infer<typeof noteSchema>) {
  const {target:t,message,replacement} = body
  if (replacement !== undefined && (!replacement.trim() || replacement===t.quote || t.kind==='region'))
    throw new BadRequestError('Invalid replacement')
  if (!replacement && !message) throw new BadRequestError('Enter a comment')
  if (t.kind==='prose' && !propose(await runs(sql,edition),t.segment,t.from,t.to,t.quote))
    throw new ConflictError('Select text within a single passage')
  if (t.kind==='text' && !t.quote.trim()) throw new BadRequestError('Select text')
  const note:ProofNote = {id:key(),target:t,replacement,state:replacement && t.kind!=='prose'?'check':'open',
    events:[{actor:user.id,name:user.name,at:new Date().toISOString(),action:replacement?'suggest':'comment',message}]}
  await sql.query('INSERT INTO workspace_notes(id,edition_id,data) VALUES ($1,$2,$3)',[note.id,edition,note])
  return note
}

// Only the member route supplies the project and draft services, and only for an owner.
export async function changeNote(sql:Sql,edition:string,user:Actor,note:string,body:z.infer<typeof actionSchema>,
                                 author?:{deps:Deps;project:ProjectMeta}) {
  const {action,message} = body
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
  const owner = !!author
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
    if (author && action==='accept' && t.kind==='prose' && current.state==='open') {
      const {deps,project}=author
      const {id}=project
      const {collab,history}=deps
      const replacement = current.replacement
      const old = await runs(sql,edition)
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
}
