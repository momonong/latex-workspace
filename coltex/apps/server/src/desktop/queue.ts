import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { transaction } from '../agent/access.ts'
import { HttpError } from '../errors.ts'

type Sql = Pool | PoolClient
export type Tool = 'codex' | 'claude'
type Request = { requestId: string; deviceId: string; path: string; instruction: string; tools: Tool[] }
export type Task = { id: string; projectId: string; path: string; instruction: string; tool: Tool; hash: string }
export type Device = { id: string; userId: string; digest: string }

export const denied = () => new HttpError(403, 'denied')
export const conflict = () => new HttpError(409, 'conflict')
export const limit = () => new HttpError(429, 'limit')

const active = `FROM project_members m JOIN projects p ON p.id=m.project_id
  JOIN "user" u ON u.id=m.user_id WHERE u.banned IS NOT TRUE
  AND p.owner_id=m.user_id AND m.role='owner' AND NOT p.template_only
  AND m.archived_at IS NULL AND m.trashed_at IS NULL`
const stillOwned = `EXISTS (SELECT 1 ${active} AND p.id=t.project_id AND m.user_id=t.user_id)`

export async function owner(sql: Sql, userId: string, projectId: string) {
  const result = await sql.query(`SELECT 1 ${active} AND m.user_id=$1 AND p.id=$2 FOR SHARE OF p,m,u`, [userId, projectId])
  if (!result.rowCount) throw denied()
}

// A worker may already have run the model when its connection drops. Never put a
// leased task back on the queue. Deadlines also apply to every transition below.
export async function expire(sql: Sql, userId: string) {
  await sql.query(`UPDATE desktop_tasks t SET
    status=CASE WHEN status='queued' THEN 'expired' ELSE 'unknown' END,
    error=CASE WHEN status='queued' THEN NULL ELSE 'unknown' END, lease_digest=NULL,lease_expires_at=NULL
    WHERE user_id=$1 AND status IN ('queued','running','finishing')
      AND (expires_at<=clock_timestamp() OR lease_expires_at<=clock_timestamp() OR NOT EXISTS
        (SELECT 1 FROM desktop_devices d WHERE d.id=t.device_id AND d.user_id=t.user_id AND d.expires_at>clock_timestamp()))`, [userId])
}

export async function history(sql: Sql, userId: string, projectId: string, requestId?: string) {
  const { rows } = await sql.query(`SELECT t.id,t.request_id AS "requestId",t.device_id AS "deviceId",t.tool,t.status,t.path,
    t.instruction,t.created_at AS "createdAt",result.id AS "draftId",result.draft_label AS label,t.summary,t.build,t.error
    FROM desktop_tasks t LEFT JOIN projects result ON result.id=t.draft_id
      AND EXISTS (SELECT 1 ${active} AND p.id=result.id AND m.user_id=t.user_id)
    WHERE t.user_id=$1 AND t.project_id=$2 AND ($3::uuid IS NULL OR t.request_id=$3) AND ${stillOwned}
    ORDER BY (t.status IN ('queued','running','finishing')) DESC,t.created_at DESC,t.tool DESC LIMIT 100`,
  [userId, projectId, requestId ?? null])
  return rows
}

export async function previous(sql: Sql, userId: string, projectId: string, request: Request) {
  const receipt = await sql.query('SELECT quantity FROM desktop_requests WHERE user_id=$1 AND request_id=$2',
    [userId, request.requestId])
  if (!receipt.rowCount) return
  const tasks = await history(sql, userId, projectId, request.requestId)
  if (tasks.length !== receipt.rows[0].quantity || tasks.length !== request.tools.length ||
    tasks.some(t => !request.tools.includes(t.tool) || request.deviceId !== t.deviceId ||
      request.path !== t.path || request.instruction !== t.instruction)) throw conflict()
  return { tasks }
}

export async function enqueue(db: Pool, userId: string, projectId: string, request: Request, hash: string) {
  return transaction(db, async sql => {
    // Serialize the request receipt, both inserts and the daily limit per user.
    await sql.query('SELECT id FROM "user" WHERE id=$1 FOR UPDATE', [userId])
    await owner(sql, userId, projectId)
    const existing = await previous(sql, userId, projectId, request)
    if (existing) return existing
    const device = await sql.query(`SELECT 1 FROM desktop_devices WHERE user_id=$1 AND id=$2
      AND tools @> $3::text[] AND expires_at>clock_timestamp() FOR SHARE`, [userId, request.deviceId, request.tools])
    if (!device.rowCount) throw denied()
    const result = await sql.query(`INSERT INTO desktop_requests(user_id,request_id,quantity)
      SELECT $1,$2,$3::smallint
      WHERE (SELECT count(*) FROM desktop_tasks WHERE user_id=$1 AND status IN ('queued','running','finishing'))+$3 <= 10
      AND (SELECT coalesce(sum(quantity),0) FROM desktop_requests WHERE user_id=$1
        AND created_at>=date_trunc('day',now(),'UTC'))+$3 <= 30`, [userId, request.requestId, request.tools.length])
    if (!result.rowCount) throw limit()
    for (const tool of request.tools) {
      await sql.query(`INSERT INTO desktop_tasks(id,user_id,request_id,project_id,device_id,tool,path,instruction,source_digest)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [randomUUID(), userId, request.requestId, projectId, request.deviceId, tool, request.path, request.instruction, hash])
    }
    return { tasks: await history(sql, userId, projectId, request.requestId) }
  })
}

export async function cancel(db: Pool, userId: string, id: string) {
  const result = await db.query(`UPDATE desktop_tasks t SET status='cancelled',lease_digest=NULL,lease_expires_at=NULL
    WHERE user_id=$1 AND id=$2 AND status IN ('queued','running') AND ${stillOwned}`, [userId, id])
  if (!result.rowCount) throw conflict()
}

export async function identify(sql: Sql, digest: string): Promise<Device> {
  const { rows } = await sql.query(`SELECT d.id,d.user_id AS "userId" FROM desktop_devices d
    JOIN "user" u ON d.user_id=u.id WHERE d.token_digest=$1 AND d.expires_at>clock_timestamp()
    AND u.banned IS NOT TRUE`, [digest])
  if (!rows[0]) throw denied()
  return { ...rows[0], digest }
}

export async function claim(db: Pool, device: Device, tools: Tool[], lease: string) {
  return transaction(db, async sql => {
    // Serialize polls for a device. A different tool may work on its own task.
    const seen = await sql.query(`UPDATE desktop_devices SET last_seen=clock_timestamp()
      WHERE id=$1 AND token_digest=$2 AND expires_at>clock_timestamp() AND tools @> $3::text[]`,
    [device.id, device.digest, tools])
    if (!seen.rowCount) throw denied()
    await expire(sql, device.userId)
    const { rows } = await sql.query<Task>(`UPDATE desktop_tasks SET status='running',lease_digest=$4,
      lease_expires_at=clock_timestamp()+interval '90 seconds',expires_at=clock_timestamp()+interval '60 minutes'
      WHERE id=(SELECT t.id FROM desktop_tasks t WHERE t.user_id=$1 AND t.device_id=$2
        AND t.status='queued' AND t.expires_at>clock_timestamp() AND t.tool=ANY($3::text[]) AND ${stillOwned}
        AND NOT EXISTS (SELECT 1 FROM desktop_tasks b WHERE b.device_id=t.device_id AND b.tool=t.tool
          AND b.status IN ('running','finishing'))
        ORDER BY t.created_at,t.tool DESC LIMIT 1 FOR UPDATE OF t SKIP LOCKED)
      RETURNING id,project_id AS "projectId",tool,path,instruction,source_digest AS hash`,
    [device.userId, device.id, tools, lease])
    return rows[0]
  })
}

const changes = {
  heartbeat: "lease_expires_at=clock_timestamp()+interval '90 seconds'",
  finishing: `status='finishing',lease_expires_at=clock_timestamp()+interval '15 minutes',
    expires_at=clock_timestamp()+interval '15 minutes'`,
  blocked: "status='failed',error='blocked',lease_digest=NULL,lease_expires_at=NULL",
  failed: "status='failed',error='failed',lease_digest=NULL,lease_expires_at=NULL",
  unknown: "status='unknown',error='unknown',lease_digest=NULL,lease_expires_at=NULL",
}
export async function transition(db: Pool, device: Device, id: string, lease: string, action: keyof typeof changes) {
  const { rows } = await db.query<Task>(`UPDATE desktop_tasks t SET ${changes[action]}
    FROM desktop_devices d WHERE t.id=$1 AND t.lease_digest=$2 AND t.status=$3 AND t.device_id=d.id
      AND t.lease_expires_at>clock_timestamp() AND t.expires_at>clock_timestamp()
      AND t.user_id=d.user_id AND d.id=$4 AND d.token_digest=$5 AND d.expires_at>clock_timestamp()
      AND t.tool=ANY(d.tools) AND ${stillOwned}
    RETURNING t.id,t.project_id AS "projectId",t.path,t.instruction,t.tool,t.source_digest AS hash`,
  [id, lease, 'running', device.id, device.digest])
  if (!rows[0]) throw conflict()
  return rows[0]
}
