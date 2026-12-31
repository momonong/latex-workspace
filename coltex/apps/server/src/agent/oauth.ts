// Native MCP clients only. No remote metadata fetch, provider credentials or ambient session as a bearer token.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { requireUser } from '../auth/fastify.ts'
import { config } from '../config.ts'
import type { Deps } from '../deps.ts'
import { BadRequestError, ForbiddenError, GoneError } from '../errors.ts'
import { addScope, choices, denied, rateLimit, scopes, transaction } from './access.ts'
import type { Grant } from './types.ts'
import { agentTransport } from './transport.ts'
import { suggestionRoutes } from './suggestions.ts'

const issuer = new URL(config.publicUrl).origin
const resource = issuer + '/api/mcp'
const scope = 'workspace'
const credential = () => randomBytes(32).toString('base64url')
const hash = (value: string) => createHash('sha256').update(value).digest('base64url')
const id = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const redirect = z.string().max(220).refine(value => {
  if (!/^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):[1-9]\d{3,4}\/(callback(\/[A-Za-z0-9_-]{1,128})?|oauth\/callback)$/.test(value)) return false
  try {
    const uri = new URL(value)
    return Number(uri.port) >= 1024 && uri.href === value
  } catch { return false }
})
const registration = z.object({
  redirect_uris: z.array(redirect).min(1).max(4),
  client_name: z.string().trim().min(1).max(100).regex(/^[^\p{C}]+$/u).default('MCP'),
  token_endpoint_auth_method: z.literal('none').optional(),
  grant_types: z.array(z.enum(['authorization_code', 'refresh_token'])).max(2).optional(),
  response_types: z.array(z.literal('code')).max(1).optional(),
})
const authorization = z.object({
  response_type: z.literal('code'), redirect_uri: redirect, client_id: id,
  code_challenge_method: z.literal('S256'), code_challenge: id,
  state: z.string().min(1).max(1024).regex(/^[^\p{C}]+$/u),
  resource: z.literal(resource).optional(), scope: z.literal(scope).optional(),
})
type Pending = z.infer<typeof authorization> & { name: string; until: number; session?: string }
const decision = z.discriminatedUnion('allow', [
  z.strictObject({ allow: z.literal(false) }),
  z.strictObject({
    allow: z.literal(true), mode: z.enum(['read', 'suggest', 'fork', 'edit']),
    days: z.union([z.literal(1), z.literal(7), z.literal(30)]),
    projects: z.array(z.string().min(1).max(100)).max(50), templates: z.boolean(),
  }),
])
const tokenParams = z.object({ client_id: id, resource: z.literal(resource).optional(), scope: z.literal(scope).optional() })
const exchange = z.discriminatedUnion('grant_type', [
  tokenParams.extend({ grant_type: z.literal('authorization_code'), code: id, redirect_uri: redirect,
    code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/) }),
  tokenParams.extend({ grant_type: z.literal('refresh_token'), refresh_token: id }),
])

async function rotate(deps: Deps, body: z.infer<typeof exchange>) {
  return transaction(deps.db.$client, async sql => {
    const first = body.grant_type === 'authorization_code'
    const where = first ? 'code_digest=$1 AND code_expires_at>now() AND challenge=$4 AND redirect_uri=$5'
      : 'refresh_digest=$1'
    const digest = hash(first ? body.code : body.refresh_token)
    const { rows } = await sql.query(`SELECT g.id, floor(extract(epoch FROM expires_at-now())) AS remaining
      FROM agent_connections g JOIN "user" u ON u.id=g.user_id WHERE ${where} AND client_id=$2 AND resource=$3
      AND expires_at>now() AND u.banned IS NOT TRUE FOR UPDATE OF g`,
    [digest, body.client_id, resource, ...(first ? [hash(body.code_verifier), body.redirect_uri] : [])])
    if (!rows[0]) {
      if (!first) await sql.query(`DELETE FROM agent_connections g USING agent_rotations r
        WHERE r.digest=$1 AND g.id=r.connection_id AND g.client_id=$2`, [digest, body.client_id])
      return null
    }
    const grantId = rows[0].id
    if (!first) await sql.query('INSERT INTO agent_rotations VALUES ($1,$2)', [digest, grantId])
    const access = credential(), refresh = credential()
    const expires = Math.min(Number(rows[0].remaining), 3600)
    await sql.query(`UPDATE agent_connections SET code_digest=NULL,access_digest=$2,refresh_digest=$3,
      access_expires_at=least(expires_at,now()+interval '1 hour') WHERE id=$1`, [grantId, hash(access), hash(refresh)])
    return { access_token: access, token_type: 'Bearer', expires_in: expires, refresh_token: refresh, scope }
  })
}

export const agentRoutes: FastifyPluginAsyncZod<Deps> = async (app, deps) => {
  const db = deps.db.$client
  const allow = rateLimit()
  const pending = new Map<string, Pending>()
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store').header('Referrer-Policy', 'no-referrer')
    const needsOrigin = req.method !== 'GET' && req.routeOptions.url?.startsWith('/api/') && req.routeOptions.url !== '/api/mcp'
    if ((needsOrigin || req.headers.origin !== undefined) && req.headers.origin !== issuer)
      throw new ForbiddenError('Expected same origin')
    if (req.routeOptions.url?.startsWith('/oauth/') && !allow(req.ip + req.routeOptions.url, req.routeOptions.url === '/oauth/token' ? 90 : 20))
      return reply.code(429).send({ error: 'temporarily_unavailable' })
  })
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 8192 }, (_req, text, done) => {
    const form = new URLSearchParams(String(text))
    if (new Set(form.keys()).size !== form.size) return done(new BadRequestError('Repeated field'))
    done(null, Object.fromEntries(form))
  })
  for (const suffix of ['/api/mcp', '']) {
    app.get('/.well-known/oauth-protected-resource' + suffix, async () => ({
      resource, authorization_servers: [issuer], scopes_supported: [scope], bearer_methods_supported: ['header'],
    }))
  }
  app.get('/.well-known/oauth-authorization-server', async () => ({
    issuer, authorization_endpoint: issuer + '/oauth/authorize', token_endpoint: issuer + '/oauth/token',
    registration_endpoint: issuer + '/oauth/register', revocation_endpoint: issuer + '/oauth/revoke',
    scopes_supported: [scope], grant_types_supported: ['authorization_code', 'refresh_token'],
    response_types_supported: ['code'], code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'], authorization_response_iss_parameter_supported: true,
  }))
  app.post('/oauth/register', { bodyLimit: 8192 }, async (req, reply) => {
    const parsed = registration.safeParse(req.body)
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_client_metadata' })
    const { redirect_uris, client_name } = parsed.data
    const clientId = credential()
    await db.query(`DELETE FROM agent_connections WHERE expires_at<=now() OR (code_digest IS NOT NULL AND code_expires_at<=now())`)
    await db.query(`DELETE FROM agent_clients c WHERE registered_at<now()-interval '30 days'
      AND NOT EXISTS (SELECT 1 FROM agent_connections g WHERE g.client_id=c.id)`)
    const inserted = await db.query(`INSERT INTO agent_clients(id,name,redirects)
      SELECT $1,$2,$3 WHERE (SELECT count(*) FROM agent_clients)<10000`, [clientId, client_name, redirect_uris])
    if (!inserted.rowCount) return reply.code(429).send({ error: 'temporarily_unavailable' })
    return reply.code(201).send({ client_id: clientId, client_name, redirect_uris, token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope })
  })

  app.get('/oauth/authorize', async (req, reply) => {
    const parsed = authorization.safeParse(req.query)
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' })
    const { client_id, redirect_uri } = parsed.data
    const client = (await db.query('SELECT name,redirects FROM agent_clients WHERE id=$1', [client_id])).rows[0]
    // Native clients choose a fresh ephemeral port. Require the registered host and path.
    const stable = (uri: string) => uri.replace(/:\d+\//, '/')
    if (!client?.redirects.some((uri: string) => stable(uri) === stable(redirect_uri)))
      return reply.code(400).send({ error: 'invalid_request' })
    for (const [key, request] of pending) if (request.until <= Date.now()) pending.delete(key)
    if (pending.size >= 512) return reply.code(429).send({ error: 'temporarily_unavailable' })
    const key = credential()
    pending.set(key, { ...parsed.data, name: client.name, until: Date.now() + 600_000 })
    return reply.redirect(issuer + '/#/connect-ai/' + key)
  })

  const requestSchema = { params: z.object({ id }) }
  function readRequest(key: string, sessionId: string | null) {
    const request = pending.get(key)
    if (!request || !sessionId || request.until <= Date.now() || (request.session && request.session !== sessionId))
      throw new GoneError('Request expired. Restart login from your AI tool.')
    return request
  }

  app.get('/api/agent/requests/:id', { schema: requestSchema }, async req => {
    const user = requireUser(req)
    const request = readRequest(req.params.id, req.sessionId)
    request.session = req.sessionId!
    return { clientName: request.name, redirectUri: request.redirect_uri, projects: await choices(db, user.id) }
  })
  app.post('/api/agent/requests/:id', { schema: { ...requestSchema, body: decision }, bodyLimit: 16384 }, async req => {
    const user = requireUser(req)
    const key = req.params.id
    const request = readRequest(key, req.sessionId)
    if (!request.session) throw denied()
    pending.delete(key)
    const url = new URL(request.redirect_uri)
    url.searchParams.set('state', request.state)
    url.searchParams.set('iss', issuer)
    const body = req.body
    if (body.allow) {
      if ((!body.projects.length && !body.templates) || new Set(body.projects).size !== body.projects.length ||
          (body.templates && !['fork', 'edit'].includes(body.mode))) throw denied()
      const code = credential()
      const grant = { id: randomUUID(), userId: user.id, mode: body.mode, templates: body.templates }
      await transaction(db, async sql => {
        await sql.query(`INSERT INTO agent_connections
          (id,user_id,client_id,resource,mode,templates,expires_at,code_digest,challenge,redirect_uri)
          VALUES ($1,$2,$3,$4,$5,$6,now()+$7*interval '1 day',$8,$9,$10)`,
        [grant.id, user.id, request.client_id, resource, body.mode, body.templates, body.days,
          hash(code), request.code_challenge, request.redirect_uri])
        for (const project of [...body.projects].sort()) await addScope(sql, grant, project, false)
      })
      url.searchParams.set('code', code)
    } else url.searchParams.set('error', 'access_denied')
    return { redirectUri: url.href }
  })

  app.post('/oauth/token', { bodyLimit: 8192 }, async (req, reply) => {
    const parsed = exchange.safeParse(req.body)
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' })
    return await rotate(deps, parsed.data) ?? reply.code(400).send({ error: 'invalid_grant' })
  })
  app.post('/oauth/revoke', { bodyLimit: 8192 }, async (req, reply) => {
    const parsed = z.object({ token: id }).safeParse(req.body)
    if (parsed.success) await db.query('DELETE FROM agent_connections WHERE access_digest=$1 OR refresh_digest=$1', [hash(parsed.data.token)])
    return reply.code(200).send('')
  })
  app.get('/api/agent/connections', async req => {
    const user = requireUser(req)
    const { rows } = await db.query(`SELECT g.id,c.name AS "clientName",g.mode,g.templates,g.expires_at AS "expiresAt",
      g.last_used_at AS "lastUsedAt",g.access_digest IS NULL AS pending FROM agent_connections g JOIN agent_clients c ON c.id=g.client_id
      WHERE g.user_id=$1 AND g.expires_at>now() AND (g.access_digest IS NOT NULL OR g.code_expires_at>now()) ORDER BY g.expires_at`, [user.id])
    const connections = []
    for (const row of rows) connections.push({ ...row, projects: await scopes(db, { ...row, userId: user.id }, undefined, true) })
    return { connections }
  })
  app.delete('/api/agent/connections/:id', { schema: { params: z.object({ id: z.uuid() }) } }, async (req, reply) => {
    await db.query('DELETE FROM agent_connections WHERE id=$1 AND user_id=$2', [req.params.id, requireUser(req).id])
    return reply.code(204).send()
  })

  const project = '/api/projects/:id/agent-access'
  const schema = { params: z.object({ id: z.string().min(1).max(100) }) }
  app.get(project, { schema }, async req => {
    await deps.projects.requireAccess(req.params.id, requireUser(req).id, 'owner')
    return { editors: !!(await db.query('SELECT 1 FROM agent_editor_consent WHERE project_id=$1', [req.params.id])).rowCount }
  })
  app.put(project, { schema: { ...schema, body: z.strictObject({ editors: z.boolean() }) } }, async req => {
    const user = requireUser(req)
    const projectId = req.params.id
    await transaction(db, async sql => {
      if (!(await sql.query('SELECT id FROM projects WHERE id=$1 AND owner_id=$2 FOR UPDATE', [projectId,user.id])).rowCount)
        throw denied()
      if (req.body.editors) await sql.query('INSERT INTO agent_editor_consent VALUES ($1) ON CONFLICT DO NOTHING', [projectId])
      else {
        await sql.query('DELETE FROM agent_editor_consent WHERE project_id=$1', [projectId])
        await sql.query('DELETE FROM agent_scopes WHERE project_id=$1 AND user_id<>$2', [projectId,user.id])
      }
    })
    return req.body
  })
  await app.register(suggestionRoutes, deps)
  await app.register(agentTransport, { ...deps, resource, authenticate: async (header: string | undefined) => {
    if (!header || !/^Bearer [A-Za-z0-9_-]{43}$/i.test(header)) return null
    return (await db.query<Grant>(`UPDATE agent_connections g SET last_used_at=now() FROM "user" u
      WHERE g.user_id=u.id AND u.banned IS NOT TRUE AND access_digest=$1 AND resource=$2
      AND access_expires_at>now() AND expires_at>now() RETURNING g.id,g.user_id AS "userId",g.mode,g.templates`,
    [hash(header.slice(7)), resource])).rows[0] ?? null
  } })
}
