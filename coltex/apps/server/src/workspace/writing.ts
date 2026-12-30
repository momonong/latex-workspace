// LaTeX Workspace · Only the grant client can authorize external processing.
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/client.ts'
import { ConflictError, ForbiddenError, HttpError, ServiceUnavailableError } from '../errors.ts'
import { accountLimits } from './access.ts'
import { getGrant, generate } from './grant-client.ts'

export const grantClient = { getGrant, generate }
export type GrantClient = typeof grantClient
type Query = Pick<Db, 'execute'>
const microsPerCent = 10_000
const grantSchema = z.object({
  id: z.string().min(1).max(256).regex(/^\S+$/),
  model: z.string().min(1).max(128).regex(/^\S+$/),
  expiresAt: z.iso.datetime({ offset: true }),
  capMicros: z.int().positive(),
  holdMicros: z.int().positive(),
})
type Grant = z.infer<typeof grantSchema>
const valid = (grant: Grant) => grant.holdMicros <= grant.capMicros && Date.parse(grant.expiresAt) > Date.now()
const unavailable = () => new ServiceUnavailableError('GPT grant-only access is unavailable. Sending is disabled.')

async function currentGrant(client: GrantClient) {
  try {
    const grant = grantSchema.safeParse(await client.getGrant())
    if (grant.success && valid(grant.data)) return grant.data
  } catch {
    // Provider details are private. A failed check must not block revoking consent.
  }
  return null
}

// Personal limits span all grants and projects. The site cap includes deleted accounts.
// Keep cents out of every admission decision, including the last fraction of a cent.
async function balance(db: Query, userId: string, grant: Grant | null) {
  const { rows: [row] } = await db.execute(sql`
    SELECT
      coalesce(sum(cost_micros) FILTER (WHERE user_id=${userId}), 0) AS used,
      coalesce(sum(hold_micros) FILTER (WHERE user_id=${userId} AND cost_micros IS NULL), 0) AS held,
      coalesce(sum(coalesce(cost_micros, hold_micros)) FILTER (WHERE grant_id=${grant?.id ?? null}), 0) AS total
    FROM workspace_writing_ledger WHERE user_id=${userId} OR grant_id=${grant?.id ?? null}`)
  const used = Number(row.used), held = Number(row.held), total = Number(row.total)
  if (![used, held, total].every(n => Number.isSafeInteger(n) && n >= 0)) throw unavailable()
  const siteRemaining = grant && valid(grant) ? grant.capMicros - total : 0
  return {
    usedCents: Math.ceil(used / microsPerCent),
    heldCents: Math.ceil(held / microsPerCent),
    available: !!grant && siteRemaining >= grant.holdMicros,
    remaining(budgetCents: number) {
      return Math.max(0, Math.min(siteRemaining, budgetCents * microsPerCent - used - held))
    },
  }
}

export async function usage(db: Query, userId: string, client: GrantClient) {
  const { usedCents, heldCents, available } = await balance(db, userId, await currentGrant(client))
  return { usedCents, heldCents, available }
}

async function enabled(db: Query, projectId: string) {
  const { rows } = await db.execute(sql`SELECT 1 FROM workspace_writing_permissions w
    JOIN projects p ON p.id=w.project_id AND p.owner_id=w.owner_id WHERE w.project_id=${projectId}`)
  return !!rows.length
}

export async function writingStatus(db: Db, client: GrantClient, projectId: string, userId: string, owner: boolean) {
  const grant = await currentGrant(client)
  const { aiEnabled, budgetCents } = await accountLimits(db, userId)
  const { usedCents, heldCents, available, remaining } = await balance(db, userId, grant)
  const amount = remaining(budgetCents)
  return {
    owner, projectEnabled: await enabled(db, projectId), allowed: aiEnabled,
    budgetCents, usedCents, heldCents, available,
    remainingCents: grant && amount >= grant.holdMicros ? Math.floor(amount / microsPerCent) : 0,
    model: grant?.model ?? null, expiresAt: grant ? new Date(grant.expiresAt).toISOString() : null,
  }
}

// Recheck identity, membership and ownership after any waits. setLimits locks this
// same user row. Project consent and ownership transfers lock this same project row.
async function lockAccess(tx: Query, projectId: string, userId: string, ownerOnly: boolean) {
  const actor = await tx.execute(sql`SELECT id FROM "user" WHERE id=${userId} AND banned IS NOT TRUE FOR UPDATE`)
  if (!actor.rows.length) throw new ForbiddenError('Account unavailable')
  const { rows: [member] } = await tx.execute(sql`SELECT p.owner_id,m.role FROM projects p
    JOIN project_members m ON m.project_id=p.id WHERE p.id=${projectId} AND m.user_id=${userId}
    FOR UPDATE OF p,m`)
  const owner = member?.role === 'owner' && member.owner_id === userId
  if (!owner && (ownerOnly || member?.role !== 'editor')) throw new ForbiddenError('Project access denied')
}

export async function setWriting(db: Db, client: GrantClient, projectId: string, userId: string, enable: boolean) {
  const grant = enable ? await currentGrant(client) : null
  await db.transaction(async tx => {
    await lockAccess(tx, projectId, userId, true)
    if (!enable) {
      await tx.execute(sql`DELETE FROM workspace_writing_permissions WHERE project_id=${projectId}`)
      return
    }
    if (!grant || !(await balance(tx, userId, grant)).available) throw unavailable()
    await tx.execute(sql`INSERT INTO workspace_writing_permissions(project_id, owner_id) VALUES(${projectId}, ${userId})
      ON CONFLICT(project_id) DO UPDATE SET owner_id=excluded.owner_id`)
  })
}

type WritingRequest = { requestId: string; instruction: string; text: string }
export async function write(db: Db, client: GrantClient, projectId: string, userId: string, input: WritingRequest) {
  const grant = await currentGrant(client)
  if (!grant) throw unavailable()
  const { requestId, instruction, text } = input
  // One short critical section across all workers. Never hold locks across an API call.
  await db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('workspace-writing-reserve'))`)
    await lockAccess(tx, projectId, userId, false)
    const { aiEnabled, budgetCents } = await accountLimits(tx, userId)
    if (!aiEnabled || !(await enabled(tx, projectId))) throw new ForbiddenError('Writing access disabled')
    const prior = await tx.execute(sql`SELECT 1 FROM workspace_writing_ledger WHERE request_id=${requestId}`)
    if (prior.rows.length) throw new ConflictError('Writing request already reserved')
    const funds = await balance(tx, userId, grant)
    if (!funds.available || funds.remaining(budgetCents) < grant.holdMicros) {
      throw new HttpError(429, 'Insufficient writing allowance')
    }
    await tx.execute(sql`INSERT INTO workspace_writing_ledger(request_id, grant_id, user_id, project_id, hold_micros)
      VALUES (${requestId}, ${grant.id}, ${userId}, ${projectId}, ${grant.holdMicros})`)
  }, { isolationLevel: 'read committed' })

  // From commit onwards a crash, timeout or ambiguous settlement must retain the
  // reservation. Never retry, store the prompt/result, or log provider exceptions.
  if (!valid(grant)) throw unavailable()
  try {
    const result = await client.generate({ grantId: grant.id, requestId, instruction, text })
    const cost = result.costMicros
    if (!Number.isSafeInteger(cost) || cost <= 0 || cost > grant.holdMicros ||
        typeof result.text !== 'string' || !result.text.trim()) throw unavailable()
    const settled = await db.execute(sql`UPDATE workspace_writing_ledger SET cost_micros=${cost}
      WHERE request_id=${requestId} AND cost_micros IS NULL RETURNING request_id`)
    if (!settled.rows.length) throw unavailable()
    return { text: result.text }
  } catch {
    throw new ServiceUnavailableError('Writing result unknown. Reservation retained. Do not resend.')
  }
}
