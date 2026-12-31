import { randomBytes, randomUUID } from 'node:crypto'
import type { FastifyError, FastifyRequest } from 'fastify'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { ProjectId } from '@coltex/shared'
import { rateLimit, transaction } from '../agent/access.ts'
import { digest, visiblePath } from '../agent/document-source.ts'
import { requireUser } from '../auth/fastify.ts'
import { config } from '../config.ts'
import type { Deps } from '../deps.ts'
import { HttpError } from '../errors.ts'
import { cancel, claim, conflict, denied, enqueue, expire, history, identify, limit, owner, previous, transition } from './queue.ts'
import { buildResult, capture, createResult, readSource } from './snapshots.ts'

const origin = new URL(config.publicUrl).origin
const secret = () => randomBytes(32).toString('base64url')
const credential = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const tools = z.array(z.enum(['codex','claude'])).min(1).max(2).refine(t => new Set(t).size === t.length)
const empty = z.strictObject({})
const params = z.object({ id: z.uuid() })
const project = z.object({ id: ProjectId })
const validText = (s: string) => s.isWellFormed() && !s.includes('\0')
const dispatch = z.strictObject({
  requestId: z.uuid().toLowerCase(), deviceId: z.uuid().toLowerCase(), tools,
  path: z.string().max(512).regex(/\.(tex|ltx)$/i).refine(visiblePath),
  instruction: z.string().trim().min(1).max(3000).refine(validText),
})
const redeem = z.strictObject({
  code: credential, name: z.string().trim().min(1).max(80).regex(/^[^\p{C}]+$/u), tools,
})
const maxBytes = 96 * 1024
const edit = z.strictObject({
  before: z.string().min(1).max(maxBytes).refine(validText), after: z.string().max(maxBytes).refine(validText),
})
const finish = z.union([
  z.strictObject({ lease: credential, edits: z.array(edit).min(1).max(50), summary: z.string().max(1000).refine(validText) }),
  z.strictObject({ lease: credential, error: z.enum(['blocked','failed','unknown']) }),
])

// Never echo parser input, private document paths, SQL errors or provider output.
function reason(error: unknown) {
  if (!(error instanceof HttpError)) return 'failed'
  if (error.statusCode === 409) return error.message === 'conflict' ? 'conflict' : 'stale'
  if (error.statusCode === 400) return 'invalid'
  if ([401,403,404].includes(error.statusCode)) return 'denied'
  return error.statusCode === 429 ? 'limit' : 'failed'
}

export const desktopRoutes: FastifyPluginAsyncZod<Deps> = async (app, deps) => {
  const db = deps.db.$client
  const allow = rateLimit()
  app.setErrorHandler((err: FastifyError, _req, reply) => {
    const status = err.statusCode && err.statusCode < 500 ? err.statusCode : 500
    const code = err instanceof HttpError ? reason(err) : status < 500 ? 'invalid' : 'failed'
    return reply.code(status).send({ error: code })
  })
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store').header('Referrer-Policy', 'no-referrer')
    if (req.url.includes('?')) throw new HttpError(400, 'invalid')
    if (!allow('ip:' + req.ip, 600)) throw limit()
  })

  // The application runs one server. Opportunistic maintenance needs no worker,
  // timer or background connection and is not relied on for authorization.
  let nextCleanup = 0
  async function cleanup() {
    if (Date.now() < nextCleanup) return
    nextCleanup = Date.now() + 300_000
    await db.query('DELETE FROM desktop_pairs WHERE expires_at<=clock_timestamp()')
    await db.query('DELETE FROM desktop_devices WHERE expires_at<=clock_timestamp()')
    await db.query("DELETE FROM desktop_tasks WHERE created_at<now()-interval '30 days'")
  }

  async function web(req: FastifyRequest) {
    if (req.headers.authorization !== undefined ||
      ((req.method !== 'GET' || req.headers.origin !== undefined) && req.headers.origin !== origin)) throw denied()
    const { id } = requireUser(req)
    const session = await db.query(`SELECT 1 FROM "session" s JOIN "user" u ON u.id=s.user_id
      WHERE s.id=$1 AND s.user_id=$2 AND s.impersonated_by IS NULL AND s.expires_at>clock_timestamp()
        AND u.banned IS NOT TRUE`, [req.sessionId, id])
    if (!session.rowCount) throw denied()
    await cleanup()
    return id
  }

  async function worker(req: FastifyRequest) {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')
    if (!match || req.headers.cookie !== undefined || req.headers.origin !== undefined || req.user) throw denied()
    const device = await identify(db, digest(match[1]!))
    if (!allow('worker:' + device.id, 120)) throw limit()
    await cleanup()
    return device
  }

  app.get('/devices', async req => {
    const user = await web(req)
    const { rows: devices } = await db.query(`SELECT id,name,tools,expires_at AS "expiresAt",
      coalesce(last_seen>clock_timestamp()-interval '45 seconds',false) AS online
      FROM desktop_devices WHERE user_id=$1 AND expires_at>clock_timestamp() ORDER BY name,id`, [user])
    return { devices }
  })

  app.post('/pair', { schema: { body: empty }, bodyLimit: 1024 }, async req => {
    const user = await web(req)
    if (!allow('pair:' + user, 8)) throw limit()
    const code = secret()
    return transaction(db, async sql => {
      const account = await sql.query('SELECT 1 FROM "user" WHERE id=$1 AND banned IS NOT TRUE FOR UPDATE', [user])
      if (!account.rowCount) throw denied()
      const { rows } = await sql.query(`INSERT INTO desktop_pairs(user_id,code_digest) VALUES ($1,$2)
        ON CONFLICT(user_id) DO UPDATE SET code_digest=excluded.code_digest,expires_at=excluded.expires_at
        RETURNING expires_at AS "expiresAt"`, [user, digest(code)])
      return { code, expiresAt: rows[0].expiresAt }
    })
  })

  app.post('/redeem', { schema: { body: redeem }, bodyLimit: 2048 }, async req => {
    if (req.user || req.headers.cookie !== undefined || req.headers.authorization !== undefined ||
      req.headers.origin !== undefined) throw denied()
    if (!allow('redeem:' + req.ip, 20)) throw limit()
    const { name, tools, code } = req.body
    const token = secret()
    return transaction(db, async sql => {
      const { rows: [account] } = await sql.query(`SELECT u.id FROM "user" u JOIN desktop_pairs p ON p.user_id=u.id
        WHERE p.code_digest=$1 AND u.banned IS NOT TRUE FOR UPDATE OF u`, [digest(code)])
      if (!account) throw denied()
      const claimed = await sql.query(`DELETE FROM desktop_pairs WHERE user_id=$1 AND code_digest=$2
        AND expires_at>clock_timestamp()`, [account.id, digest(code)])
      if (!claimed.rowCount) throw denied()
      const { rows } = await sql.query(`INSERT INTO desktop_devices(id,user_id,name,tools,token_digest)
        SELECT $1,$2,$3,$4,$5 WHERE (SELECT count(*) FROM desktop_devices
          WHERE user_id=$2 AND expires_at>clock_timestamp())<5 RETURNING expires_at AS "expiresAt"`,
      [randomUUID(), account.id, name, tools, digest(token)])
      if (!rows[0]) throw limit()
      return { token, expiresAt: rows[0].expiresAt }
    })
  })

  app.post('/devices/:id/revoke', { schema: { params, body: empty }, bodyLimit: 1024 }, async req => {
    const user = await web(req)
    const deleted = await db.query('DELETE FROM desktop_devices WHERE id=$1 AND user_id=$2', [req.params.id, user])
    if (!deleted.rowCount) throw denied()
    return { ok: true }
  })

  app.get('/projects/:id/tasks', { schema: { params: project } }, async req => {
    const user = await web(req)
    await owner(db, user, req.params.id)
    await expire(db, user)
    return { tasks: await history(db, user, req.params.id) }
  })

  app.post('/projects/:id/tasks', { schema: { params: project, body: dispatch }, bodyLimit: 24576 }, async req => {
    const user = await web(req)
    if (!allow('submit:' + user, 30)) throw limit()
    const { id } = req.params
    await owner(db, user, id)
    await expire(db, user)
    const existing = await previous(db, user, id, req.body)
    if (existing) return existing
    const device = await db.query(`SELECT 1 FROM desktop_devices WHERE user_id=$1 AND id=$2
      AND tools @> $3::text[] AND expires_at>clock_timestamp()`, [user, req.body.deviceId, req.body.tools])
    if (!device.rowCount) throw denied()
    const hash = await capture(deps, user, id, req.body.path)
    return enqueue(db, user, id, req.body, hash)
  })

  app.post('/tasks/:id/cancel', { schema: { params, body: empty }, bodyLimit: 1024 }, async req => {
    const user = await web(req)
    await expire(db, user)
    await cancel(db, user, req.params.id)
    return { ok: true }
  })

  app.post('/claim', { schema: { body: z.strictObject({ tools }) }, bodyLimit: 1024 }, async req => {
    const device = await worker(req)
    const lease = secret()
    const task = await claim(db, device, req.body.tools, digest(lease))
    if (!task) return { task: null }
    const { id, projectId, path, hash, tool, instruction } = task
    try {
      const text = await readSource(deps, device.userId, projectId, path, hash)
      if (Buffer.byteLength(text) > maxBytes) throw new HttpError(400, 'invalid')
      await transition(db, device, id, digest(lease), 'heartbeat')
      return { task: { id, tool, path, instruction, text, lease } }
    } catch (error) {
      const code = reason(error)
      await db.query(`UPDATE desktop_tasks SET status='failed',error=$3,lease_digest=NULL,lease_expires_at=NULL
        WHERE id=$1 AND lease_digest=$2 AND status='running'`,
      [id, digest(lease), code === 'conflict' || code === 'limit' ? 'failed' : code])
      if (code === 'failed') throw error
      return { task: null }
    }
  })

  app.post('/tasks/:id/heartbeat', { schema: { params, body: z.strictObject({ lease: credential }) }, bodyLimit: 1024 }, async req => {
    const device = await worker(req)
    await transition(db, device, req.params.id, digest(req.body.lease), 'heartbeat')
    await db.query('UPDATE desktop_devices SET last_seen=clock_timestamp() WHERE id=$1', [device.id])
    return { ok: true }
  })

  app.post('/tasks/:id/finish', { schema: { params, body: finish }, bodyLimit: 512 * 1024 }, async req => {
    const device = await worker(req)
    const { userId } = device
    const { id } = req.params
    const lease = digest(req.body.lease)
    if ('error' in req.body) {
      await transition(db, device, id, lease, req.body.error)
      return { ok: true }
    }

    // Linearization point for cancellation. Do not hold a database connection
    // while taking the live document lock, creating the new draft or compiling.
    const task = await transition(db, device, id, lease, 'finishing')
    const { summary, edits } = req.body
    let draftId: string
    try {
      const result = await createResult(deps, userId, task.projectId, task.path, task.hash, task.tool, edits, async (tx, draft) => {
        // Lock the authority again *after* the file copy. Revocation during the
        // copy rolls back the whole fork, including the first group assignment.
        const grant = await tx.execute(sql`SELECT 1 FROM desktop_devices d
          JOIN "user" u ON d.user_id=u.id
          JOIN project_members m ON m.user_id=d.user_id
          WHERE d.id=${device.id} AND d.user_id=${userId} AND d.token_digest=${device.digest}
          AND d.expires_at>clock_timestamp() AND u.banned IS NOT TRUE
          AND m.project_id=${task.projectId} AND m.role='owner'
          AND m.archived_at IS NULL AND m.trashed_at IS NULL FOR SHARE OF d,u,m`)
        if (!grant.rowCount) throw denied()
        const receipt = await tx.execute(sql`UPDATE desktop_tasks SET draft_id=${draft}, summary=${summary}
          WHERE id=${id} AND device_id=${device.id} AND user_id=${userId} AND lease_digest=${lease}
          AND status='finishing' AND lease_expires_at>clock_timestamp() AND expires_at>clock_timestamp()
          AND draft_id IS NULL`)
        if (!receipt.rowCount) throw conflict()
      })
      draftId = result.draftId
    } catch (error) {
      const code = reason(error)
      const known = ['invalid', 'denied', 'stale'].includes(code)
      await db.query(`UPDATE desktop_tasks SET status=$3,error=$4,lease_digest=NULL,lease_expires_at=NULL
        WHERE id=$1 AND lease_digest=$2 AND status='finishing'`,
      [id, lease, known ? 'failed' : 'unknown', known ? code : 'unknown'])
      throw error
    }
    const build = await buildResult(deps, userId, draftId).catch(() => 'failed' as const)
    const complete = await db.query(`UPDATE desktop_tasks SET status='completed',build=$3,
      lease_digest=NULL,lease_expires_at=NULL WHERE id=$1 AND lease_digest=$2 AND status='finishing'`, [id, lease, build])
    if (!complete.rowCount) throw conflict()
    await deps.notifications.desktopResult(userId, task.projectId).catch(() => {})
    return { ok: true }
  })
}
