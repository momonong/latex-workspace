import { randomUUID } from 'node:crypto'
import { ProjectId, type ProjectMeta, type ProofNote } from '@coltex/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { Deps } from '../deps.ts'
import { requireUser } from '../auth/fastify.ts'
import { BadRequestError, ConflictError } from '../errors.ts'
import { capture, digest } from '../proof/editions.ts'
import { matchChange, propose } from '../proof/text.ts'
import { denied } from './access.ts'
import { sourcePath } from './document-source.ts'
import type { AgentTool } from './types.ts'

type Proposal = { path: string; digest: string; original: string; replacement: string }
// Only one uniquely identifiable prose run in an unchanged source file is eligible.
// Ambiguous text, syntax, equations and stale locations remain available for manual review.
async function locate(deps: Deps, project: ProjectMeta, s: Proposal) {
  const { tex, segments } = await capture(deps, project, false)
  const text = tex.get(s.path)?.text
  if (!text || digest(text) !== s.digest) return
  const at = text.indexOf(s.original)
  if (at < 0 || text.indexOf(s.original, at + 1) !== -1) return
  const i = segments.findIndex(run => run.path === s.path && run.start <= at && run.start + run.text.length >= at + s.original.length)
  if (i < 0) return
  const start = at - segments[i].start
  const original = propose(segments, i, start, start + s.original.length, s.original)
  const match = original && matchChange(original, s.replacement, text, segments)
  if (match && match.at === at) return { at, end: match.end, text }
}

export const reviewTools: AgentTool[] = [
  {
    name: 'read_discussions', access: 'read',
    description: 'Read comments and suggested changes on immutable review editions of this draft. These are not current source positions. No emails, names or guest links.',
    input: z.strictObject({ project: ProjectId, offset: z.int().nonnegative().default(0) }),
    async run({ deps, project }, { offset }) {
      const { rows } = await deps.db.$client.query<{ number: number; name: string; data: ProofNote }>(
        `SELECT e.number, e.info->>'name' AS name, n.data FROM workspace_editions e JOIN workspace_notes n ON n.edition_id=e.id
         WHERE e.project_id=$1 ORDER BY e.number DESC,n.created_at,n.id LIMIT 11 OFFSET $2`, [project.id, offset])
      const threads = rows.slice(0,10).map(({ number, name, data }) => ({
        edition: number, name, id: data.id, state: data.state, target: data.target, replacement: data.replacement,
        events: data.events.slice(-10).map(({ at, action, message }) => ({ at, action, message })),
        earlier_events: Math.max(0, data.events.length - 10),
      }))
      return { threads, next_offset: rows.length > 10 ? offset + 10 : null }
    },
  },
  {
    name: 'suggest_change', access: 'suggest',
    description: 'Propose one unique prose replacement for the owner in Connect my AI. No source change. Unsafe or stale suggestions need manual review.',
    input: z.strictObject({
      project: ProjectId, path: z.string().min(1).max(512), sha256: z.string().regex(/^[0-9a-f]{64}$/),
      old_text: z.string().min(1).max(4000), new_text: z.string().min(1).max(4000), reason: z.string().trim().min(1).max(1000),
    }),
    async run(ctx, args) {
      const s = { path: sourcePath(args.path), digest: args.sha256, original: args.old_text, replacement: args.new_text }
      if (!/\.(tex|ltx)$/i.test(s.path) || s.original === s.replacement || !s.original.trim() ||
          [s.original, s.replacement, args.reason].some(v => v.includes('\0') || !v.isWellFormed()))
        throw new BadRequestError('Propose a change to TeX prose')
      const state = await locate(ctx.deps, ctx.project, s) ? 'pending' : 'check'
      const id = randomUUID()
      await ctx.recheck()
      await ctx.deps.db.$client.query(`INSERT INTO agent_suggestions
        (id,project_id,user_id,path,digest,original,replacement,reason,state) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, ctx.project.id, ctx.userId, s.path, s.digest, s.original, s.replacement, args.reason, state])
      return { id, state, applied: false }
    },
  },
]

export const suggestionRoutes: FastifyPluginAsyncZod<Deps> = async (app, deps) => {
  const db = deps.db.$client
  const base = '/api/agent/suggestions'
  app.get(base, async req => {
    const user = requireUser(req)
    const { rows } = await db.query(`SELECT s.id,p.name,coalesce(p.draft_label,'A') AS label,s.project_id AS project,
      s.path,s.original,s.replacement,s.reason,s.state,u.name AS author
      FROM agent_suggestions s JOIN projects p ON p.id=s.project_id JOIN "user" u ON u.id=s.user_id
      WHERE p.owner_id=$1 AND s.state IN ('pending','check','applying') ORDER BY s.created_at,s.id LIMIT 21`, [user.id])
    return { suggestions: rows.slice(0,20), more: rows.length > 20 }
  })
  app.post(base + '/:id', { schema: { params: z.object({ id: z.uuid() }),
    body: z.strictObject({ action: z.enum(['accept','dismiss']) }) } }, async req => {
    const user = requireUser(req)
    const { id } = req.params
    const accept = req.body.action === 'accept'
    const s = (await db.query(`UPDATE agent_suggestions s SET state=$3 FROM projects p WHERE s.id=$1
      AND p.id=s.project_id AND p.owner_id=$2 AND (s.state='pending' OR (s.state='check' AND $3='dismissed'))
      RETURNING s.*`, [id, user.id, accept ? 'applying' : 'dismissed'])).rows[0]
    if (!s) throw new ConflictError('This suggestion is not available. Refresh the list.')
    if (!accept) return { state: 'dismissed' }
    // Write the intent first. Never automatically replay an interrupted edit.
    let applied = false
    try {
      const owner = async () => deps.projects.requireAccess(s.project_id, user.id, 'owner')
      const { project } = await owner()
      const patch = await locate(deps, project, s)
      if (patch && deps.collab.patchAgentText) {
        await deps.history.commit(project.id, user.id, 'Before AI suggestion ' + id)
        applied = await deps.collab.patchAgentText(project.id, s.path, user.id, patch.text, patch.at, patch.end,
          s.replacement, async () => {
            if ((await owner()).project.rootFile !== project.rootFile) throw denied()
          })
        if (applied) await deps.history.commit(project.id, user.id, 'Applied AI suggestion ' + id)
      }
    } finally {
      await db.query('UPDATE agent_suggestions SET state=$2 WHERE id=$1', [id, applied ? 'accepted' : 'check'])
    }
    return { state: applied ? 'accepted' : 'check' }
  })
}
