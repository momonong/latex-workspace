// LaTeX Workspace · account entitlements are not provider authorization.
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ProjectId, WorkspaceAllowance } from '@coltex/shared'
import { requireAdmin, requireManager, requireUser } from '../auth/fastify.ts'
import type { Deps } from '../deps.ts'
import { HttpError } from '../errors.ts'
import { accountLimits, setLimits } from './access.ts'

export const workspaceRoutes: FastifyPluginAsyncZod<Deps> = async (app, { db, projects }) => {
  const params = z.object({ id: z.string().min(1) })
  const limits = WorkspaceAllowance.extend({ reserved: z.number(), accepted: z.number(), available: z.boolean() })
  app.get('/admin/users/:id/allowance', { schema: { params, response: { 200: limits } } }, async req => {
    requireAdmin(req)
    return { ...await accountLimits(db, req.params.id), available: false }
  })
  app.put('/admin/users/:id/allowance', { schema: { params, body: WorkspaceAllowance, response: { 200: limits } } }, async req => {
    requireAdmin(req)
    return { ...await setLimits(db, req.params.id, req.body), available: false }
  })
  app.get('/admin/invitation-slots', async req => {
    const { inviteLimit, reserved, accepted } = await accountLimits(db, requireManager(req).id)
    return { inviteLimit, reserved, accepted }
  })

  // Preview only. No API key, account flag, model or browser input can enable dispatch.
  const path = '/projects/:id/writing'
  const schema = { params: z.object({ id: ProjectId }) }
  app.get(path, { schema }, async req => {
    const user = requireUser(req)
    const { role } = await projects.requireAccess(req.params.id, user.id, 'editor')
    const { aiEnabled, budgetCents } = await accountLimits(db, user.id)
    return { owner: role === 'owner', projectEnabled: false, allowed: aiEnabled, budgetCents, remainingCents: 0, available: false }
  })
  app.route({
    method: ['PUT', 'POST'], url: path, schema, bodyLimit: 65536,
    async handler(req) {
      await projects.requireAccess(req.params.id, requireUser(req).id, req.method === 'PUT' ? 'owner' : 'editor')
      throw new HttpError(503, 'GPT grant-only access is not verified. Sending is disabled.')
    },
  })
}
