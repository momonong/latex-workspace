import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ProjectId, type ProjectSummary } from '@coltex/shared'
import { requireUser } from '../auth/fastify.ts'
import { checkBibliography } from '../agent/document-inspection.ts'
import { digest, projectPath, visiblePath } from '../agent/document-source.ts'
import type { Deps } from '../deps.ts'
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../errors.ts'
import { compareParagraphs } from '../projects/paragraphs.ts'

const params = z.object({ id: ProjectId })
const filePath = z.string().min(1).max(512)
const hash = z.string().regex(/^[0-9a-f]{64}$/)
const compare = z.strictObject({ other: ProjectId, path: filePath.optional() })
const adopt = z.strictObject({ other: ProjectId, path: filePath, targetHash: hash, sourceHash: hash, row: z.int().nonnegative() })
const maxFile = 1024 * 1024
const maxTotal = 64 * maxFile
const maxLines = 20_000
const tex = /\.(tex|ltx)$/i
const stale = () => new ConflictError('The draft comparison changed. Compare again.')

// Check both memberships in one database snapshot. Group membership never grants access.
function active(list: ProjectSummary[], id: string) {
  const item = list.find(p => p.id === id && !p.archived && !p.trashed)
  if (!item) throw new NotFoundError('Project not found')
  if (item.role !== 'owner' && item.role !== 'editor') throw new ForbiddenError('Requires editor access')
  return item
}

async function pair(deps: Deps, userId: string, id: string, other: string, writing = false) {
  const list = await deps.projects.listForUser(userId)
  const a = active(list, id)
  const b = active(list, other)
  if (id === other || !a.draft || a.draft.group !== b.draft?.group || a.ownerId !== b.ownerId)
    throw new BadRequestError('Choose two versions of the same project')
  const owner = a.role === 'owner' && a.ownerId === userId
  if (writing && !owner) throw new ForbiddenError('Only the owner can adopt a paragraph')
  return { target: a, owner }
}

type Entry = { hash: string; text: boolean }

function readable(bytes: Buffer): string | undefined {
  if (bytes.length > maxFile || bytes.includes(0)) return
  // Many tiny lines can otherwise expand to hundreds of thousands of diff rows.
  let lines = 1
  for (const byte of bytes) if (byte === 10 && ++lines > maxLines) return
  const value = bytes.toString('utf8')
  if (Buffer.from(value).equals(bytes)) return value
}

// Keep only the selected text in memory. Digest binary assets too, even for identical sizes.
function capture(deps: Deps, id: string, path: string, selectedOnly = false) {
  return deps.collab.mutate(id, async () => {
    const { files } = await deps.store.listTree(id)
    if (files.length > 2048 || files.reduce((n, f) => n + f.size, 0) > maxTotal)
      throw new BadRequestError('Comparison limited to 2048 files and 64 MiB per draft')
    const entries = new Map<string, Entry>()
    let selected: string | undefined
    for (const file of files) {
      if ((selectedOnly && file.path !== path) || !visiblePath(file.path)) continue
      const bytes = await deps.store.readFile(id, file.path)
      const value = file.binary ? undefined : readable(bytes)
      const text = value !== undefined
      entries.set(file.path, { hash: digest(bytes), text })
      if (file.path === path && text) selected = value
    }
    return { entries, selected }
  })
}

export const draftComparisonRoutes: FastifyPluginAsyncZod<Deps> = async (app, deps) => {
  const base = '/projects/:id/drafts'
  app.addHook('onRequest', async (_req, reply) => {
    reply.header('Cache-Control', 'private, no-store')
  })

  app.get(base + '/bibliography', { schema: { params } }, async req => {
    const userId = requireUser(req).id
    const check = async () => active(await deps.projects.listForUser(userId), req.params.id)
    const result = await checkBibliography({ deps, project: await check() })
    await check()
    return result
  })

  app.post(base + '/compare', { schema: { params, body: compare } }, async req => {
    const userId = requireUser(req).id
    const { id } = req.params
    const { other } = req.body
    const { target } = await pair(deps, userId, id, other)
    const path = projectPath(req.body.path ?? target.rootFile)
    const a = await capture(deps, id, path)
    const b = await capture(deps, other, path)
    const files = [...new Set([...a.entries.keys(), ...b.entries.keys()])].sort().map(path => {
      const x = a.entries.get(path)
      const y = b.entries.get(path)
      return {
        path, text: x?.text !== false && y?.text !== false,
        status: !x ? 'source-only' : !y ? 'target-only' : x.hash === y.hash ? 'same' : 'changed',
      }
    })
    const comparable = files.find(f => f.path === path)?.text
    const supported = a.selected !== undefined && b.selected !== undefined && tex.test(path) &&
      !(await deps.linkedFiles.list(id)).some(f => f.path === path)
    const rows = comparable ? compareParagraphs(a.selected ?? '', b.selected ?? '').map(row => ({
      before: row.before, after: row.after, line: row.line, otherLine: row.otherLine, kind: row.kind,
      reason: supported ? row.reason : 'unsupported',
    })) : []
    const { owner } = await pair(deps, userId, id, other)
    return {
      files, path, rows, canApply: owner && supported,
      targetHash: a.entries.get(path)?.hash ?? null, sourceHash: b.entries.get(path)?.hash ?? null,
    }
  })

  app.post(base + '/adopt', { schema: { params, body: adopt } }, async req => {
    const userId = requireUser(req).id
    const { id } = req.params
    const { other, row, targetHash, sourceHash } = req.body
    const path = projectPath(req.body.path)
    const authorize = async () => {
      await pair(deps, userId, id, other, true)
      if ((await deps.linkedFiles.list(id)).some(f => f.path === path)) throw stale()
    }
    await authorize()
    if (!tex.test(path) || !deps.collab.patchAgentText) throw stale()
    const a = await capture(deps, id, path, true)
    const b = await capture(deps, other, path, true)
    if (a.selected === undefined || b.selected === undefined ||
        a.entries.get(path)?.hash !== targetHash || b.entries.get(path)?.hash !== sourceHash) throw stale()
    // Never accept a replacement, range or trust decision supplied by the browser.
    const change = compareParagraphs(a.selected, b.selected)[row]
    if (!change || change.kind === 'same' || change.reason !== null) throw stale()
    const { at, end, replacement } = change
    const next = a.selected.slice(0, at) + replacement + a.selected.slice(end)
    if (next === a.selected || !next.isWellFormed() || readable(Buffer.from(next)) === undefined) throw stale()
    await authorize()
    const checkpoint = await deps.history.commit(id, userId, 'Before paragraph adoption')
    const saved = await deps.history.readFile(id, checkpoint.versionId, path)
    if (!saved || digest(saved) !== targetHash) throw stale()
    const applied = await deps.collab.patchAgentText(id, path, userId, a.selected, at, end, replacement,
      authorize, { projectId: other, expected: b.selected })
    if (!applied) throw stale()
    await deps.history.commit(id, userId, 'Adopted paragraph at ' + path + ':' + change.line)
    return { ok: true }
  })
}
