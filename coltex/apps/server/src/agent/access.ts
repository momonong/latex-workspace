import type { Pool, PoolClient } from 'pg'
import type { Deps } from '../deps.ts'
import { ForbiddenError } from '../errors.ts'
import type { AgentTool, Grant, Scope } from './types.ts'

export const denied = () => new ForbiddenError('This connection does not have access. Check the selected draft and permissions.')
type Sql = Pool | PoolClient

export async function transaction<T>(db: Pool, run: (sql: PoolClient) => Promise<T>): Promise<T> {
  const sql = await db.connect()
  try {
    await sql.query('BEGIN')
    const out = await run(sql)
    await sql.query('COMMIT')
    return out
  } catch (error) {
    await sql.query('ROLLBACK')
    throw error
  } finally {
    sql.release()
  }
}

// This view is also used at the last possible moment before edits. No family-wide,
// site-admin, group-admin or invitation-based permissions.
const eligible = `FROM project_members m
  JOIN projects p ON p.id=m.project_id
  JOIN "user" u ON u.id=m.user_id
  WHERE m.user_id=$1 AND u.banned IS NOT TRUE AND NOT p.template_only
  AND m.archived_at IS NULL AND m.trashed_at IS NULL
  AND ((m.role='owner' AND p.owner_id=m.user_id) OR (m.role='editor' AND EXISTS
      (SELECT 1 FROM agent_editor_consent c WHERE c.project_id=m.project_id)))`

export async function choices(sql: Sql, userId: string) {
  return (await sql.query<Omit<Scope, 'editable'>>(`SELECT p.id,p.name,coalesce(p.draft_label,'A') AS label,m.role
    ${eligible} ORDER BY p.updated_at DESC`, [userId])).rows
}

export async function addScope(sql: Sql, grant: Grant, projectId: string, created: boolean) {
  // Lock membership and project while rechecking consent. Disabling editor access takes
  // the same project lock before purging scopes.
  await sql.query('SELECT id FROM projects WHERE id=$1 FOR SHARE', [projectId])
  const result = await sql.query(`INSERT INTO agent_scopes(connection_id,user_id,project_id,editable)
    SELECT $2,m.user_id,p.id,$4 ${eligible} AND p.id=$3 AND (NOT $5 OR m.role='owner')
    FOR SHARE OF m,u`, [grant.userId, grant.id, projectId, created || grant.mode === 'edit', created || grant.mode === 'fork'])
  if (!result.rowCount) throw denied()
}

export async function scopes(sql: Sql, grant: Grant, projectId?: string, showPending = false) {
  return (await sql.query<Scope>(`SELECT p.id,p.name,coalesce(p.draft_label,'A') AS label,m.role,
    (SELECT editable FROM agent_scopes WHERE connection_id=$2 AND project_id=p.id) AS editable
    ${eligible} AND ($3::text IS NULL OR p.id=$3) AND EXISTS
    (SELECT 1 FROM agent_scopes s JOIN agent_connections g ON g.id=s.connection_id
      WHERE s.connection_id=$2 AND s.user_id=m.user_id AND s.project_id=p.id
      AND g.expires_at>now() AND (g.access_digest IS NOT NULL OR ($4 AND g.code_expires_at>now())))
    ORDER BY p.name,label`, [grant.userId, grant.id, projectId ?? null, showPending])).rows
}

export function permits(grant: Grant, access: AgentTool['access'], scope?: Scope): boolean {
  switch (access) {
    case 'global': return true
    case 'templates': return grant.templates && (grant.mode === 'edit' || grant.mode === 'fork')
    case 'read': return !!scope
    case 'suggest': return !!scope && (grant.mode === 'suggest' || grant.mode === 'edit' || scope.editable)
    case 'convert': return grant.templates && permits(grant, 'fork', scope)
    case 'fork': return scope?.role === 'owner' && (grant.mode === 'fork' || grant.mode === 'edit')
    case 'write': return !!scope?.editable && (grant.mode === 'fork' || grant.mode === 'edit')
  }
}

export async function resolveScope(deps: Deps, grant: Grant, id: string, access: AgentTool['access']) {
  const [scope] = await scopes(deps.db.$client, grant, id)
  if (!scope || !permits(grant, access, scope)) throw denied()
  const { project, role } = await deps.projects.requireAccess(id, grant.userId, scope.role)
  if (role !== scope.role) throw denied()
  return { project, role }
}

// Single-instance server. Bound memory even when addresses / clients keep changing.
export function rateLimit() {
  const counts = new Map<string, number>()
  let minute = 0
  return (key: string, max: number) => {
    const now = Math.floor(Date.now() / 60_000)
    if (now !== minute) { counts.clear(); minute = now }
    const count = counts.get(key) ?? 0
    if (count >= max || (!count && counts.size >= 4096)) return false
    counts.set(key, count + 1)
    return true
  }
}
