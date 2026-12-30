import type { SecretBox } from '../ai/credentials.ts'
import crypto from 'node:crypto'
import { and, asc, count, desc, eq, gt, isNull, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { customAlphabet } from 'nanoid'
import { passwordProblem, type WorkspaceAllowance, type SetupBody, type InviteRole, type Invite, type InviteInfo, type ManagedUser, type UserMatch, type UserRole } from '@coltex/shared'
import type { Db } from '../db/client.ts'
import { account as credentials, aiUserGroups, invites, signInLocks, teamMembers, user } from '../db/schema.ts'
import { BadRequestError, ConflictError, ForbiddenError, GoneError, NotFoundError } from '../errors.ts'
import { checkIssuer, redeemAllowance } from '../workspace/access.ts'
import type { Auth } from './auth.ts'

const newInviteId = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyz', 16)
/** Arbitrary constant identifying the first-run setup advisory lock. */
const SETUP_LOCK_KEY = 4_217_001

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0]

type Viewer = { id: string; role?: string | null }
const leader = alias(user, 'leader')

/** Account lifecycle that sits outside better-auth: first-run setup and invites. */
export class AccountService {
  private readonly db: Db
  private readonly auth: Auth

  /** Seals invitation tokens, so pending links can be shown again (never stored in the clear). */
  private readonly box: SecretBox

  constructor(db: Db, auth: Auth, box: SecretBox) {
    this.db = db
    this.auth = auth
    this.box = box
  }

  async needsSetup(): Promise<boolean> {
    const [row] = await this.db.select({ n: count() }).from(user)
    return row!.n === 0
  }

  /** Create the first administrator. Only possible while there are no users. */
  async setup(account: SetupBody): Promise<string> {
    return this.db.transaction(async tx => {
      const { rows } = await tx.execute<{ locked: boolean }>(sql`select pg_try_advisory_xact_lock(${SETUP_LOCK_KEY}) as locked`)
      if (!rows[0]?.locked) throw new ConflictError('Setup is already in progress')
      const [existing] = await tx.select({ id: user.id }).from(user).limit(1)
      if (existing) throw new ConflictError('ColTex is already set up')
      return (await this.createUser(tx, account, 'admin')).username
    })
  }

  /** Admins invite members into their own team; the system administrator also invites admins. */
  async createInvite(
    creator: Viewer,
    opts: { allowance?: WorkspaceAllowance; email?: string; role: InviteRole; expiresInDays: number; aiGroupId?: string | null },
  ): Promise<{ invite: Invite; token: string }> {
    if (creator.role !== 'admin' && opts.role !== 'user') throw new ForbiddenError('Only the system administrator can invite admins')
    // AI access is the system administrator's to give.
    if (creator.role !== 'admin' && opts.aiGroupId) throw new ForbiddenError('Only the system administrator can choose an AI group')
    const createdBy = creator.id
    const token = crypto.randomBytes(32).toString('base64url')
    const grant = opts.allowance
    if (grant && creator.role !== 'admin') throw new ForbiddenError('Only system administrators can set limits')
    if (grant?.inviteLimit && opts.role !== 'manager') throw new BadRequestError('Only team managers have invitation slots')
    return this.db.transaction(async tx => {
      const role = await checkIssuer(tx, creator.id, opts.role, true, true)
      if (role !== creator.role) throw new ForbiddenError('Role changed')
      const [row] = await tx
        .insert(invites)
        .values({
          id: newInviteId(),
          tokenHash: hashToken(token),
          tokenSealed: this.box.seal(token),
          email: opts.email?.toLowerCase() ?? null,
          role: opts.role,
          aiGroupId: opts.aiGroupId ?? null,
          createdBy,
          expiresAt: new Date(Date.now() + opts.expiresInDays * 86_400_000),
        })
        .returning()
      if (grant) {
        await tx.execute(sql`INSERT INTO workspace_invite_allowances(invite_id, invite_limit, ai_enabled, budget_cents)
          VALUES (${row!.id}, ${grant.inviteLimit}, ${grant.aiEnabled}, ${grant.budgetCents})`)
      }
      return { invite: { ...this.toInvite(row!, null), allowance: grant }, token }
    })
  }

  /** Exact handles only. A member cannot browse the directory or discover email addresses. */
  async searchUsers(query: string): Promise<UserMatch[]> {
    const handle = query.trim().replace(/^@/, '').toLowerCase()
    return this.db
      .select({ id: user.id, name: user.name, username: user.username, email: sql<null>`null` })
      .from(user)
      .where(and(eq(user.username, handle), or(isNull(user.banned), eq(user.banned, false))))
      .limit(1)
  }

  /** All invitations for the system administrator; an admin's own for admins. */
  async listInvites(viewer: Viewer): Promise<Invite[]> {
    const rows = await this.db
      .select({ invite: invites, usedByUsername: user.username, usedByEmail: user.email })
      .from(invites)
      .leftJoin(user, eq(user.id, invites.usedBy))
      .where(viewer.role === 'admin' ? undefined : eq(invites.createdBy, viewer.id))
      .orderBy(desc(invites.createdAt))
    const grants = viewer.role === 'admin'
      ? (await this.db.execute<WorkspaceAllowance & { id: string }>(sql`SELECT invite_id AS id, invite_limit AS "inviteLimit",
        ai_enabled AS "aiEnabled", budget_cents AS "budgetCents" FROM workspace_invite_allowances`)).rows : []
    const byInvite = new Map(grants.map(({ id, ...grant }) => [id, grant]))
    return rows.map(r => ({ ...this.toInvite(r.invite, viewer.role === 'admin' ? r.usedByEmail : null, r.usedByUsername), allowance: byInvite.get(r.invite.id) }))
  }

  async revokeInvite(id: string, viewer: Viewer): Promise<void> {
    const own = viewer.role === 'admin' ? undefined : eq(invites.createdBy, viewer.id)
    const deleted = await this.db.delete(invites).where(and(eq(invites.id, id), isNull(invites.usedAt), own)).returning()
    if (deleted.length === 0) throw new NotFoundError('Invite not found or already used')
  }

  async inviteInfo(token: string): Promise<InviteInfo> {
    const row = await this.findUsableInvite(token)
    return { email: row.email, role: row.role, expiresAt: row.expiresAt.toISOString() }
  }

  /** Claim and create together. A conflict must not burn the link or leave a partial account. */
  async acceptInvite(token: string, account: SetupBody): Promise<string> {
    return this.db.transaction(async tx => {
      const candidate = await this.findUsableInvite(token, tx)
      const [invite] = await tx
        .update(invites)
        .set({ usedAt: sql`clock_timestamp()` })
        .where(and(eq(invites.id, candidate.id), isNull(invites.usedAt), gt(invites.expiresAt, sql`clock_timestamp()`)))
        .returning()
      if (!invite) throw new GoneError('This invite link is invalid, expired, or already used')
      if (invite.email && invite.email !== account.email?.toLowerCase()) {
        throw new BadRequestError('This invite is for a different email address')
      }
      const { id: userId, username } = await this.createUser(tx, account, invite.role)
      await tx.update(invites).set({ usedBy: userId }).where(eq(invites.id, invite.id))
      await redeemAllowance(tx, invite.id, userId)
      // A member an admin invited joins that admin's team, never their AI group.
      const [creator] = invite.createdBy ? await tx.select({ role: user.role }).from(user).where(eq(user.id, invite.createdBy)) : []
      const team = creator?.role === 'manager' && invite.role === 'user' ? invite.createdBy : null
      if (team) await tx.insert(teamMembers).values({ userId, managerId: team }).onConflictDoNothing()
      const groupId = invite.aiGroupId
      if (groupId) await tx.insert(aiUserGroups).values({ userId, groupId }).onConflictDoNothing()
      return username
    })
  }

  // ---- Managing accounts: system administrator only ----

  /** Only the system administrator may browse accounts. */
  async listUsers(viewer: Viewer): Promise<ManagedUser[]> {
    if (viewer.role !== 'admin') throw new ForbiddenError('System administrator access required')
    const rows = await this.db
      .select({ u: user, managerId: teamMembers.managerId, leaderRole: leader.role, lockedAt: signInLocks.lockedAt })
      .from(user)
      .leftJoin(teamMembers, eq(teamMembers.userId, user.id))
      .leftJoin(leader, eq(leader.id, teamMembers.managerId))
      .leftJoin(signInLocks, eq(signInLocks.userId, user.id))
      .orderBy(asc(user.createdAt))
    return rows.map(r => ({
      id: r.u.id,
      name: r.u.name,
      username: r.u.username,
      email: r.u.email,
      role: (r.u.role ?? 'user') as UserRole,
      banned: !!r.u.banned,
      createdAt: r.u.createdAt.toISOString(),
      managerId: r.u.role === 'user' && r.leaderRole === 'manager' ? r.managerId : null,
      locked: !!r.lockedAt,
      twoFactor: !!r.u.twoFactorEnabled,
    }))
  }

  async setPassword(viewer: Viewer, userId: string, password: string): Promise<void> {
    await this.managed(viewer, userId)
    const problem = passwordProblem(password)
    if (problem) throw new BadRequestError(problem)
    const ctx = await this.auth.$context
    await ctx.internalAdapter.updatePassword(userId, await ctx.password.hash(password))
  }

  /** Suspend (signed out, can't sign in) or reactivate. */
  async suspend(viewer: Viewer, userId: string, suspended: boolean): Promise<void> {
    await this.managed(viewer, userId)
    const ctx = await this.auth.$context
    await ctx.internalAdapter.updateUser(userId, { banned: suspended, banReason: null, banExpires: null })
    if (suspended) await ctx.internalAdapter.deleteUserSessions(userId)
  }

  /** Delete the account; better-auth's delete hooks remove the projects they own with their files. */
  async deleteUser(viewer: Viewer, userId: string): Promise<void> {
    await this.managed(viewer, userId)
    const ctx = await this.auth.$context
    await ctx.internalAdapter.deleteUserSessions(userId)
    await ctx.internalAdapter.deleteUser(userId)
  }

  /** Member or admin (system administrator only; that role itself is never given). */
  async setRole(viewer: Viewer, userId: string, role: InviteRole): Promise<void> {
    if (viewer.role !== 'admin') throw new ForbiddenError('Only the system administrator can change roles')
    await this.managed(viewer, userId)
    await this.db.transaction(async tx => {
      await tx.update(user).set({ role }).where(eq(user.id, userId))
      if (role === 'user') {
        await tx.delete(invites).where(and(eq(invites.createdBy, userId), isNull(invites.usedAt)))
        await tx.execute(sql`UPDATE workspace_allowances SET invite_limit=0 WHERE user_id=${userId}`)
      }
    })
  }

  /** Put a member in an admin's team, or in none (system administrator only). */
  async setTeam(viewer: Viewer, userId: string, managerId: string | null): Promise<void> {
    if (viewer.role !== 'admin') throw new ForbiddenError('Only the system administrator can move people between teams')
    const target = await this.managed(viewer, userId)
    if (target.role !== 'user') throw new BadRequestError('Only members are in a team')
    if (!managerId) {
      await this.db.delete(teamMembers).where(eq(teamMembers.userId, userId))
      return
    }
    const [lead] = await this.db.select({ role: user.role }).from(user).where(eq(user.id, managerId))
    if (lead?.role !== 'manager') throw new BadRequestError('A team is led by an admin')
    await this.db.insert(teamMembers).values({ userId, managerId }).onConflictDoUpdate({ target: teamMembers.userId, set: { managerId } })
  }

  /** Team managers can issue member invitations only. */
  private async managed(viewer: Viewer, userId: string): Promise<{ role: string }> {
    if (viewer.role !== 'admin') throw new ForbiddenError('System administrator access required')
    const [row] = await this.db.select({ role: user.role }).from(user).where(eq(user.id, userId))
    if (!row) throw new NotFoundError('User not found')
    const role = row.role ?? 'user'
    if (role === 'admin') throw new ForbiddenError('The system administrator changes their own account in Settings → Account')
    return { role }
  }

  /** Establish a session after a successful setup or invitation. */
  signIn(username: string, password: string): Promise<Response> {
    return this.auth.api.signInUsername({ body: { username, password }, asResponse: true })
  }

  private async findUsableInvite(token: string, tx?: Transaction) {
    const db = tx ?? this.db
    const [row] = await db
      .select()
      .from(invites)
      .where(and(eq(invites.tokenHash, hashToken(token)), isNull(invites.usedAt), gt(invites.expiresAt, sql`clock_timestamp()`)))
    if (!row) throw new GoneError('This invite link is invalid, expired, or already used')
    await checkIssuer(db, row.createdBy, row.role, false, !!tx)
    return row
  }

  // Better Auth's admin.createUser requires an email, even for username logins.
  // Use its configured password policy and hash, then persist the same credential
  // shape as the account recovery CLI, in the caller's database transaction.
  private async createUser(tx: Transaction, account: SetupBody, role: UserRole) {
    const username = account.username?.toLowerCase() ?? `member-${newInviteId()}`
    const email = account.email?.toLowerCase() || null
    const name = account.name ?? account.username ?? username
    const ctx = await this.auth.$context
    const password = await ctx.password.hash(account.password)
    const [created] = await tx
      .insert(user)
      .values({ id: crypto.randomUUID(), username, email, name, role })
      .onConflictDoNothing()
      .returning({ id: user.id, username: user.username })
    if (!created) {
      if (email && (await tx.select({ id: user.id }).from(user).where(eq(user.email, email))).length) {
        throw new ConflictError('An account with this email already exists')
      }
      throw new ConflictError('This username is already taken')
    }
    await tx.insert(credentials).values({ id: crypto.randomUUID(), providerId: 'credential', accountId: created.id, userId: created.id, password })
    return created
  }

  private toInvite(row: typeof invites.$inferSelect, usedByEmail: string | null, usedByUsername: string | null = null): Invite {
    return {
      id: row.id,
      email: row.email,
      role: row.role,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      usedAt: row.usedAt?.toISOString() ?? null,
      usedByEmail,
      usedByUsername,
      aiGroupId: row.aiGroupId,
      token: this.pendingToken(row),
    }
  }

  /** The token of an invitation that can still be used; older ones (hash only) have none. */
  private pendingToken(row: typeof invites.$inferSelect): string | null {
    if (row.usedAt || row.expiresAt <= new Date() || !row.tokenSealed) return null
    try {
      return this.box.open(row.tokenSealed)
    } catch {
      return null // sealed with another instance secret (restored without it)
    }
  }
}
