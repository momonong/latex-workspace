// LaTeX Workspace · account entitlements are not provider authorization.
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ProjectId, WorkspaceAllowance } from '@coltex/shared'
import { requireAdmin, requireManager, requireUser } from '../auth/fastify.ts'
import type { Deps } from '../deps.ts'
import { accountLimits, setLimits } from './access.ts'
import { grantClient, setWriting, usage, write, writingStatus, type GrantClient } from './writing.ts'

type WorkspaceDeps = Deps & { writingClient?: GrantClient }
export const workspaceRoutes: FastifyPluginAsyncZod<WorkspaceDeps> = async (app, { db, projects, writingClient = grantClient }) => {
  app.addHook('onRequest', async (_req, reply) => { reply.header('Cache-Control', 'private, no-store') })
  const params = z.object({ id: z.string().min(1) })
  const limits = WorkspaceAllowance.extend({
    reserved: z.number(), accepted: z.number(), available: z.boolean(), usedCents: z.number(), heldCents: z.number(),
  })
  app.get('/admin/users/:id/allowance', { schema: { params, response: { 200: limits } } }, async req => {
    requireAdmin(req)
    return { ...await accountLimits(db, req.params.id), ...await usage(db, req.params.id, writingClient) }
  })
  app.put('/admin/users/:id/allowance', { schema: { params, body: WorkspaceAllowance, response: { 200: limits } } }, async req => {
    requireAdmin(req)
    return { ...await setLimits(db, req.params.id, req.body), ...await usage(db, req.params.id, writingClient) }
  })
  app.get('/admin/invitation-slots', async req => {
    const { inviteLimit, reserved, accepted } = await accountLimits(db, requireManager(req).id)
    return { inviteLimit, reserved, accepted }
  })

  const path = '/projects/:id/writing'
  const schema = { params: z.object({ id: ProjectId }), querystring: z.strictObject({}) }
  app.get(path, { schema }, async req => {
    const user = requireUser(req)
    const { role } = await projects.requireAccess(req.params.id, user.id, 'editor')
    return writingStatus(db, writingClient, req.params.id, user.id, role === 'owner')
  })
  app.put(path, { schema: { ...schema, body: z.strictObject({ enabled: z.boolean() }) }, bodyLimit: 1024 }, async req => {
    const user = requireUser(req)
    await projects.requireAccess(req.params.id, user.id, 'owner')
    await setWriting(db, writingClient, req.params.id, user.id, req.body.enabled)
    return writingStatus(db, writingClient, req.params.id, user.id, true)
  })
  const body = z.strictObject({
    consent: z.literal(true), requestId: z.uuid(),
    instruction: z.string().min(1).max(4000).refine(value => !!value.trim()),
    text: z.string().max(12000),
  })
  app.post(path, { schema: { ...schema, body }, bodyLimit: 65536 }, async req => {
    const user = requireUser(req)
    await projects.requireAccess(req.params.id, user.id, 'editor')
    return write(db, writingClient, req.params.id, user.id, req.body)
  })
}
