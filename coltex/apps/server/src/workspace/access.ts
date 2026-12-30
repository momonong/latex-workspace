// LaTeX Workspace · site privileges do not flow through project or team roles.
import { sql } from 'drizzle-orm'
import type { WorkspaceAllowance } from '@coltex/shared'
import type { Db } from '../db/client.ts'
import { BadRequestError, ForbiddenError, NotFoundError } from '../errors.ts'

type Query = Pick<Db, 'execute'>

export async function redeemAllowance(tx: Query, inviteId: string, userId: string) {
  await tx.execute(sql`INSERT INTO workspace_allowances(user_id, invite_limit, ai_enabled, budget_cents)
    SELECT ${userId}, invite_limit, ai_enabled, budget_cents FROM workspace_invite_allowances
    WHERE invite_id = ${inviteId}`)
}

export async function accountLimits(db: Query, id: string) {
  const { rows } = await db.execute<WorkspaceAllowance & { reserved: number; accepted: number }>(sql`
    SELECT coalesce(a.invite_limit,0) AS "inviteLimit", coalesce(a.ai_enabled,false) AS "aiEnabled",
      coalesce(a.budget_cents,0) AS "budgetCents",
      (SELECT count(*)::int FROM invites WHERE created_by=u.id
        AND used_at IS NULL AND expires_at > clock_timestamp()) AS reserved,
      (SELECT count(*)::int FROM invites WHERE created_by=u.id
        AND used_at IS NOT NULL) AS accepted
    FROM "user" u LEFT JOIN workspace_allowances a ON a.user_id=u.id WHERE u.id=${id}`)
  if (!rows[0]) throw new NotFoundError('Account not found')
  return rows[0]
}

export async function setLimits(db: Db, id: string, limits: WorkspaceAllowance) {
  const { inviteLimit, aiEnabled, budgetCents } = limits
  return db.transaction(async tx => {
    const result = await tx.execute(sql`SELECT role FROM "user" WHERE id=${id} FOR UPDATE`)
    if (!result.rows.length) throw new NotFoundError('Account not found')
    if (inviteLimit && result.rows[0]?.role !== 'manager') throw new BadRequestError('Only team managers have invitation slots')
    await tx.execute(sql`INSERT INTO workspace_allowances(user_id, invite_limit, ai_enabled, budget_cents)
      SELECT id, ${inviteLimit}, ${aiEnabled}, ${budgetCents} FROM "user" WHERE id=${id}
      ON CONFLICT(user_id) DO UPDATE SET invite_limit=excluded.invite_limit,
      ai_enabled=excluded.ai_enabled, budget_cents=excluded.budget_cents`)
    return accountLimits(tx, id)
  })
}

// Serialize issuance, redemption and limit changes on the same existing account.
// Used links stay counted even after the member is moved or deleted.
export async function checkIssuer(db: Query, issuer: string | null, role: string, creating: boolean, lock: boolean) {
  if (!issuer) throw new ForbiddenError('Invitation issuer unavailable')
  const { rows } = await db.execute(sql`SELECT role, banned FROM "user" WHERE id=${issuer} ${lock ? sql`FOR UPDATE` : sql.empty()}`)
  const actor = rows[0]
  if (!actor || actor.banned) throw new ForbiddenError('Invitation issuer unavailable')
  if (actor.role === 'admin') return 'admin'
  if (actor.role !== 'manager' || role !== 'user') throw new ForbiddenError('Only team members can be invited')
  const { reserved, accepted, inviteLimit } = await accountLimits(db, issuer)
  if (reserved + accepted + Number(creating) > inviteLimit || inviteLimit === 0) {
    throw new ForbiddenError('團隊邀請名額不足 · Team invitation limit reached')
  }
  return 'manager'
}
