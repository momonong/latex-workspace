// LaTeX Workspace · 2026-12-20. Isolated editions and author-only draft access.
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import {
  AddMemberBody,
  CopyProjectBody,
  CreateProjectBody,
  DraftBody,
  ProjectId,
  ProjectMember,
  ProjectMeta,
  ProjectRole,
  ProjectSummary,
  ProjectTree,
  UpdateProjectBody,
} from '@coltex/shared'
import { requireUser, sendWebResponse } from '../auth/fastify.ts'
import { BadRequestError } from '../errors.ts'
import type { Deps } from '../deps.ts'
import { draftComparisonRoutes } from './draft-comparison.ts'

const IdParams = z.object({ id: ProjectId })

export const projectRoutes: FastifyPluginAsyncZod<Deps> = async (app, deps) => {
  const { projects, store, collab, aiSessions, history, notifications, templates, groups } = deps
  await app.register(draftComparisonRoutes, deps)
  app.get('/projects', { schema: { response: { 200: z.array(ProjectSummary) } } }, req =>
    projects.listForUser(requireUser(req).id),
  )

  app.post('/projects', { schema: { body: CreateProjectBody, response: { 201: ProjectMeta } } }, async (req, reply) => {
    const user = requireUser(req)
    const content = await templates.contents(req.body.template, user)
    let project = await projects.create(user.id, req.body.name, req.body.engine ?? content.engine, content)
    if (content.spellCheckLanguage !== undefined) {
      project = await projects.update(project.id, { spellCheckLanguage: content.spellCheckLanguage as ProjectMeta['spellCheckLanguage'] })
    }
    await history.record(project.id, 'create', [user.id])
    return reply.code(201).send(project)
  })

  app.get(
    '/projects/:id',
    {
      schema: {
        params: IdParams,
        response: {
          200: ProjectTree.extend({
            project: ProjectMeta,
            role: ProjectRole,
            /** Collaborative document ids by path, so open editors can follow renames. */
            docs: z.array(z.object({ id: z.string(), path: z.string() })),
          }),
        },
      },
    },
    async req => {
      const { project, role } = await projects.requireAccess(req.params.id, requireUser(req).id, 'viewer')
      return { project, role, ...(await store.listTree(project.id)), docs: await collab.listDocs(project.id) }
    },
  )

  // Hold the source lock across the flush and tree read, never across the destination build.
  async function copyTree(id: string, userId: string, mode: 'owner' | 'editor') {
    await projects.requireAccess(id, userId, mode)
    return collab.mutate(id, async () => {
      const { project } = await projects.requireAccess(id, userId, mode)
      const tree = await store.listTree(id)
      const files = new Map<string, Buffer>()
      for (const f of tree.files) files.set(f.path, await store.readFile(id, f.path))
      return { project, content: { files, folders: tree.folders, rootFile: project.rootFile } }
    })
  }

  // Independent copies do not belong to the source version family.
  app.post(
    '/projects/:id/copy',
    { schema: { params: IdParams, body: CopyProjectBody, response: { 201: ProjectMeta } } },
    async (req, reply) => {
      const user = requireUser(req)
      const { project, content } = await copyTree(req.params.id, user.id, 'editor')
      const copy = await projects.create(user.id, req.body.name, project.engine, content, {
        spellCheckLanguage: project.spellCheckLanguage,
      })
      await history.record(copy.id, 'copy', [user.id])
      return reply.code(201).send(copy)
    },
  )

  app.post('/projects/:id/drafts', {
    schema: { params: IdParams, body: DraftBody, response: { 201: ProjectMeta } },
  }, async (req, reply) => {
    const user = requireUser(req)
    const { project, content } = await copyTree(req.params.id, user.id, 'owner')
    const version = await projects.create(user.id, project.name, project.engine, content, {
      spellCheckLanguage: project.spellCheckLanguage,
      fork: { source: project.id, label: req.body.label },
    })
    await history.record(version.id, 'copy', [user.id])
    await collab.treeChanged(project.id)
    return reply.code(201).send(version)
  })

  app.patch('/projects/:id/drafts', {
    schema: { params: IdParams, body: DraftBody, response: { 200: ProjectMeta } },
  }, async req => {
    const user = requireUser(req)
    await projects.requireAccess(req.params.id, user.id, 'owner')
    const project = await projects.renameDraft(req.params.id, user.id, req.body.label)
    await collab.treeChanged(project.id)
    return project
  })

  app.patch('/projects/:id', { schema: { params: IdParams, body: UpdateProjectBody, response: { 200: ProjectMeta } } }, async req => {
    await projects.requireAccess(req.params.id, requireUser(req).id, 'editor')
    const project = await projects.update(req.params.id, req.body)
    // Open editors refetch the project, so everyone gets the new main file, engine or spell-check language.
    await collab.treeChanged(project.id)
    return project
  })

  app.delete('/projects/:id', { schema: { params: IdParams } }, async (req, reply) => {
    await projects.requireAccess(req.params.id, requireUser(req).id, 'owner')
    collab.closeProject(req.params.id)
    aiSessions.dropProject(req.params.id)
    history.dropProject(req.params.id)
    await collab.mutate(req.params.id, () => projects.delete(req.params.id))
    return reply.code(204).send()
  })

  // ---- Members ----

  app.get('/projects/:id/members', { schema: { params: IdParams, response: { 200: z.array(ProjectMember) } } }, async req => {
    await projects.requireAccess(req.params.id, requireUser(req).id, 'viewer')
    return projects.listMembers(req.params.id)
  })

  app.post(
    '/projects/:id/members',
    { schema: { params: IdParams, body: AddMemberBody, response: { 201: ProjectMember } } },
    async (req, reply) => {
      const me = requireUser(req)
      await projects.requireAccess(req.params.id, me.id, 'owner')
      // Older site-admin clients can still send known addresses. Do not expose that lookup to members.
      if (req.body.email && me.role !== 'admin') throw new BadRequestError('Choose an account by username')
      const member = await projects.addMember(req.params.id, req.body)
      await notifications.membership(req.params.id, me.id, member.userId, { kind: 'added', role: member.role })
      return reply.code(201).send(member)
    },
  )

  const MemberParams = IdParams.extend({ userId: z.string().min(1) })

  app.patch(
    '/projects/:id/members/:userId',
    { schema: { params: MemberParams, body: z.object({ role: ProjectRole.exclude(['owner']) }) } },
    async (req, reply) => {
      await projects.requireAccess(req.params.id, requireUser(req).id, 'owner')
      await projects.setMemberRole(req.params.id, req.params.userId, req.body.role)
      // Open connections carry the old role (e.g. write access): make them reconnect.
      collab.closeUser(req.params.id, req.params.userId)
      return reply.code(204).send()
    },
  )

  app.delete('/projects/:id/members/:userId', { schema: { params: MemberParams } }, async (req, reply) => {
    const me = requireUser(req)
    // Owners can remove anyone; members can remove themselves (leave the project).
    await projects.requireMembership(req.params.id, me.id, req.params.userId === me.id ? 'viewer' : 'owner')
    await projects.removeMember(req.params.id, req.params.userId)
    collab.closeUser(req.params.id, req.params.userId)
    await notifications.forgetProject(req.params.id, req.params.userId)
    // Someone also in a group the project is shared with keeps it through the group.
    await groups.sync([[req.params.id, req.params.userId]], me.id)
    return reply.code(204).send()
  })

  app.post(
    '/projects/:id/transfer',
    { schema: { params: IdParams, body: z.object({ userId: z.string().min(1) }) } },
    async (req, reply) => {
      const me = requireUser(req)
      await projects.requireAccess(req.params.id, me.id, 'owner')
      await projects.transferOwnership(req.params.id, me.id, req.body.userId)
      collab.closeUser(req.params.id, req.body.userId)
      await notifications.membership(req.params.id, me.id, req.body.userId, { kind: 'owner' })
      return reply.code(204).send()
    },
  )
}
