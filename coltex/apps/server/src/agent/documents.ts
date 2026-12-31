import path from 'node:path'
import { stat } from 'node:fs/promises'
import { config } from '../config.ts'
import { diffLines } from 'diff'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { EngineSetting, ProjectId, VersionId, OUTPUT, WordCitationStyle } from '@coltex/shared'
import { projects } from '../db/schema.ts'
import { BadRequestError, ConflictError, NotFoundError, ServiceUnavailableError } from '../errors.ts'
import { engineFor } from '../projects/engine.ts'
import { checkBibliography, compileReport, search } from './document-inspection.ts'
import {
  digest, exactEdit, excerpt, isSource, MAX_SOURCE_BYTES, projectPath, rootPath, sourcePath,
  sourceText, validateText, visiblePath,
} from './document-source.ts'
import type { AgentTool } from './types.ts'

type Context = Parameters<AgentTool['run']>[0]
const project = ProjectId.describe('Exact authorized draft ID from list_projects')
const file = z.string().min(1).max(512).describe('Project-relative path using /, no hidden files')
const sha256 = z.string().regex(/^[0-9a-f]{64}$/).describe('Full-file SHA-256 from read_file on the live draft')
const offset = z.int().nonnegative().default(0)
const version = VersionId.optional().describe('Optional snapshot ID from list_history. Omit for the live draft')
const build = z.string().max(64).regex(/^[a-z0-9]+-[a-z0-9]+$/)
const source = z.string().max(200_000)
const image = /\.(png|jpe?g)$/i

/** Share a single bounded read path between the live tree and immutable snapshots. */
async function readBytes({ deps, project: { id } }: Context, p: string, snapshot?: string, max = MAX_SOURCE_BYTES) {
  const files = snapshot ? await deps.history.files(id, snapshot) : (await deps.store.listTree(id)).files
  const entry = files.find(f => f.path === p)
  if (!entry) throw new NotFoundError('File not found in this draft or snapshot')
  if (entry.size > max) throw new BadRequestError('File too large for this tool')
  const bytes = snapshot ? await deps.history.readFile(id, snapshot, p) : await deps.store.readFile(id, p)
  if (!bytes) throw new NotFoundError('File not found')
  if (bytes.length > max) throw new BadRequestError('File too large for this tool')
  return bytes
}

function documentPath(name: string) {
  return image.test(name) || /\.pdf$/i.test(name) ? projectPath(name) : sourcePath(name)
}

async function beforeChange(ctx: Context) {
  const id = ctx.project.id
  await ctx.recheck()
  if (!await ctx.deps.history.checkpoint(id)) throw new ConflictError('Could not save a pre-edit snapshot')
}

async function compare(ctx: Context, to: string, from: string | undefined, name: string | undefined, start: number) {
  const { history } = ctx.deps
  const id = ctx.project.id
  const base = from ?? (await history.version(id, to)).parent ?? undefined
  const changes = (await history.compare(id, base, to)).filter(c => visiblePath(c.path) && (!c.from || visiblePath(c.from)))
  if (!name) {
    return { from: base ?? null, to, changes: changes.slice(start, start + 100), next_offset: start + 100 < changes.length ? start + 100 : null }
  }
  const p = sourcePath(name)
  const change = changes.find(c => c.path === p)
  if (!change) throw new BadRequestError('Use a changed source path from compare_versions')
  const oldPath = sourcePath(change.from ?? p)
  const before = base && change.status !== 'added' ? sourceText(await readBytes(ctx, oldPath, base, 256_000)) : ''
  const after = change.status !== 'deleted' ? sourceText(await readBytes(ctx, p, to, 256_000)) : ''
  const parts = diffLines(before, after, { timeout: 100, maxEditLength: 1000 })
  if (!parts) throw new BadRequestError('Diff too large. Read each snapshot separately')
  let oldLine = 1, newLine = 1, size = 0
  const edits = []
  for (const part of parts) {
    if (part.added || part.removed) {
      size += part.value.length
      if (edits.length >= 100 || size > 40_000) throw new BadRequestError('Diff too large. Read each snapshot separately')
      edits.push({ op: part.added ? 'add' : 'remove', line: part.added ? newLine : oldLine, text: part.value })
    }
    if (!part.added) oldLine += part.count
    if (!part.removed) newLine += part.count
  }
  return { from: base ?? null, to, change, edits }
}

async function compile(ctx: Context) {
  const { builds, projects, collab, store, queue } = ctx.deps
  const id = ctx.project.id
  // Share the editor's per-project build queue. A delegated request rechecks its grant when it comes off the queue.
  const result = await builds.run(id, 'agent:' + ctx.grantId, async () => {
    const { project } = await projects.requireAccess(id, ctx.userId, 'editor')
    const rootFile = rootPath(project.rootFile)
    await collab.flushProject(id)
    if (!(await store.listTree(id)).files.some(f => f.path === rootFile)) throw new NotFoundError('Main file missing')
    const engine = await engineFor(store, project)
    await ctx.recheck()
    return queue.compile({ projectId: id, rootFile, engine, clean: false, draft: false, stopOnFirstError: false })
  })
  await ctx.recheck()
  if (!build.safeParse(result.buildId).success) throw new ServiceUnavailableError('Invalid build result')
  return compileReport(result, new Set((await store.listTree(id)).files.map(f => f.path)))
}

export const documentTools: AgentTool[] = [
  {
    name: 'list_files', access: 'read',
    description: 'List visible files and folders, their byte sizes and the current main file and engine. Page with next_offset.',
    input: z.strictObject({ project, offset }),
    run: async ({ deps, project: draft }, { offset }) => {
      await deps.collab.flushProject(draft.id)
      const tree = await deps.store.listTree(draft.id)
      const files = tree.files.filter(f => visiblePath(f.path))
      const folders = tree.folders.filter(visiblePath)
      const end = offset + 100
      return {
        root_file: draft.rootFile, engine: draft.engine,
        files: files.slice(offset, end).map(({ path, size, binary }) => ({ path, size, binary, source: isSource(path) })),
        folders: folders.slice(Math.max(0, offset - files.length), Math.max(0, end - files.length)),
        next_offset: end < files.length + folders.length ? end : null,
      }
    },
  },
  {
    name: 'read_file', access: 'read',
    description: 'Read exact UTF-8 source text plus full-file sha256. Use next_offset for another chunk (UTF-16 units). PNG/JPEG/PDF return metadata only. File limit 5 MiB.',
    input: z.strictObject({ project, path: file, version, offset, length: z.int().min(2).max(60_000).default(30_000) }),
    run: async (ctx, { path, version, offset, length }) => {
      const p = documentPath(path)
      if (!version) await ctx.deps.collab.flushProject(ctx.project.id)
      const bytes = await readBytes(ctx, p, version)
      const info = { path: p, version: version ?? null, bytes: bytes.length }
      if (!isSource(p)) return { ...info, binary: true, sha256: digest(bytes) }
      return { ...info, ...excerpt(sourceText(bytes), offset, length) }
    },
  },
  {
    name: 'read_image', access: 'read',
    description: 'Inspect a PNG or JPEG figure from this draft or a snapshot (up to 5 MiB).',
    input: z.strictObject({ project, path: file, version }),
    run: async (ctx, { path, version }) => {
      const p = projectPath(path)
      if (!image.test(p)) throw new BadRequestError('Expected PNG or JPEG')
      const bytes = await readBytes(ctx, p, version)
      const png = /\.png$/i.test(p)
      const signature = png ? '89504e470d0a1a0a' : 'ffd8ff'
      if (bytes.subarray(0, signature.length / 2).toString('hex') !== signature) throw new BadRequestError('Image signature mismatch')
      return { type: 'image', mimeType: png ? 'image/png' : 'image/jpeg', data: bytes.toString('base64') }
    },
  },
  {
    name: 'search', access: 'read',
    description: 'Find up to 80 exact single-line literal matches in current document sources. Optional file or folder. Line numbers start at 1 and UTF-16 offsets at 0.',
    input: z.strictObject({ project, query: z.string().min(1).max(300).regex(/^[^\r\n\0]+$/), path: file.optional() }),
    run: async (ctx, { query, path }) => search(ctx, query, path),
  },
  {
    name: 'check_bibliography', access: 'read',
    description: 'Check for missing literal citation keys and duplicate BibTeX entries in visible draft sources. Heuristic only, no network lookup.',
    input: z.strictObject({ project }),
    run: checkBibliography,
  },
  {
    name: 'compile', access: 'read',
    description: 'Compile the live draft with its current settings. Returns build_id, status, has_pdf and up to 80 categorized diagnostics. A PDF can exist even after an error.',
    input: z.strictObject({ project }),
    run: compile,
  },
  {
    name: 'view_pdf_page', access: 'read',
    description: 'Inspect one PDF page as an image. Use the build_id returned by compile for this draft, not a source snapshot ID.',
    input: z.strictObject({ project, build_id: build, page: z.int().min(1).max(10_000) }),
    run: async (ctx, { build_id, page }) => {
      const pdf = await ctx.deps.queue.renderPage({ projectId: ctx.project.id, buildId: build_id, page })
      await ctx.recheck()
      if (!pdf.pages) throw new NotFoundError('No PDF for that build. Compile this draft again')
      if (page > pdf.pages) throw new BadRequestError('This document has ' + pdf.pages + ' pages')
      if (!pdf.png) throw new ServiceUnavailableError('Cannot render this page')
      return { type: 'image', mimeType: 'image/png', data: pdf.png }
    },
  },
  {
    name: 'locate_in_pdf', access: 'read',
    description: 'Use SyncTeX to locate a source line in one build. Page and line start at 1, column at 0. Boxes are in big points from page top left. Empty means no match.',
    input: z.strictObject({ project, build_id: build, path: file, line: z.int().min(1).max(10_000_000), column: z.int().min(0).max(1_000_000).default(0) }),
    run: async ({ deps, project }, { build_id, path, line, column }) => {
      const result = await deps.queue.synctex({ kind: 'code', projectId: project.id, buildId: build_id, file: sourcePath(path), line, column })
      return { build_id, boxes: (result.pdf ?? []).slice(0, 50) }
    },
  },
  {
    name: 'locate_source', access: 'read',
    description: 'Use SyncTeX to map one PDF point to a project source in that build. Page starts at 1, h/v in big points from top left. Source may have changed since the build.',
    input: z.strictObject({ project, build_id: build, page: z.int().min(1).max(10_000), h: z.number().min(0).max(100_000), v: z.number().min(0).max(100_000) }),
    run: async ({ deps, project }, { build_id, page, h, v }) => {
      const { code } = await deps.queue.synctex({ kind: 'pdf', projectId: project.id, buildId: build_id, page, h, v })
      if (!code || !isSource(code.file) || !(await deps.store.listTree(project.id)).files.some(f => f.path === code.file))
        return { build_id, source: null }
      return { build_id, source: { path: code.file, line: code.line, column: code.column } }
    },
  },
  {
    name: 'export_links', access: 'read',
    description: 'Give the user private browser links to this draft, live or historical ZIP and optional specified build PDF. Browser sign-in and current access required. ZIP version and PDF build are independent.',
    input: z.strictObject({ project, version, build_id: build.optional() }),
    run: async ({ deps, project }, { version, build_id }) => {
      const origin = new URL(config.publicUrl).origin
      const base = origin + '/api/projects/' + project.id
      if (version) await deps.history.version(project.id, version)
      if (build_id && !(await stat(path.join(config.outputsDir, project.id, build_id, OUTPUT.pdf)).catch(() => null))?.isFile())
        throw new NotFoundError('PDF not found')
      return {
        editor: origin + '/#/project/' + project.id,
        zip: base + (version ? '/history/' + version : '') + '/download.zip', version: version ?? null,
        pdf: build_id ? base + '/builds/' + build_id + '/' + OUTPUT.pdf : null, build_id: build_id ?? null,
      }
    },
  },
  {
    name: 'export_word', access: 'read',
    description: 'Prepare a Word copy with an optional citation style. Give the single-use browser link only to the requesting user. Requires their signed-in session. Review formatting manually.',
    input: z.strictObject({ project, citationStyle: WordCitationStyle.optional() }),
    run: async ({ deps, userId, project }, { citationStyle }) => {
      rootPath(project.rootFile)
      const ready = await deps.word.export(project, userId, { citationStyle })
      const id = build.parse(ready.id)
      return { download: new URL(config.publicUrl).origin + '/api/projects/' + project.id + '/export/word/' + id,
        warningCount: ready.warnings.length }
    },
  },
  {
    name: 'list_history', access: 'read',
    description: 'List source snapshots in this draft, newest first. Includes the current state. Snapshot IDs are for read_file and compare_versions, not editable draft IDs.',
    input: z.strictObject({ project, before: VersionId.optional(), limit: z.int().min(1).max(30).default(10) }),
    run: async (ctx, { before, limit }) => {
      const { versions, more } = await ctx.deps.history.versions(ctx.project.id, { before, limit })
      return {
        versions: versions.map(({ id, parent, at, kind, message, labels, changes }) => ({
          id, parent, at, kind, message: message.slice(0, 200), labels: labels.slice(0, 10).map(l => l.name), changed_files: changes.length,
        })),
        next_before: more ? versions.at(-1)?.id : null,
      }
    },
  },
  {
    name: 'compare_versions', access: 'read',
    description: 'Compare source snapshots in this draft. Default from is the parent. Omit path for changed files. Give a changed source path for removed (old) and added (new) lines.',
    input: z.strictObject({ project, to: VersionId, from: VersionId.optional(), path: file.optional(), offset }),
    run: async (ctx, { to, from, path, offset }) => compare(ctx, to, from, path, offset),
  },
  {
    name: 'edit_file', access: 'write',
    description: 'Apply one live source edit after read_file. old_text must match once exactly (empty only for an empty file). On conflict reread and reconsider. Saves the previous source state.',
    input: z.strictObject({ project, path: file, sha256, old_text: source, new_text: source }),
    run: async (ctx, { path, sha256, old_text, new_text }) => {
      const { collab, history } = ctx.deps
      const p = sourcePath(path)
      const id = ctx.project.id
      if (!collab.patchAgentText) throw new ServiceUnavailableError('Live document editing unavailable')
      await collab.flushProject(id)
      const text = sourceText(await readBytes(ctx, p))
      const edit = exactEdit(text, sha256, old_text, new_text)
      await beforeChange(ctx)
      const done = await collab.patchAgentText(id, p, ctx.userId, text, edit.at, edit.end, new_text, () => ctx.recheck())
      if (!done) throw new ConflictError('File moved or changed. Read it again before editing')
      history.noteChange(id, ctx.userId, 'mcp')
      return { path: p, sha256: edit.sha256 }
    },
  },
  {
    name: 'create_file', access: 'write',
    description: 'Create a new UTF-8 document source, including parent folders. Never replaces a file. Use edit_file for existing text.',
    input: z.strictObject({ project, path: file, content: source }),
    run: async (ctx, { path, content }) => {
      const p = sourcePath(path)
      validateText(content)
      const id = ctx.project.id
      const { collab, store, projects, history } = ctx.deps
      await beforeChange(ctx)
      await collab.mutate(id, async () => {
        await ctx.recheck()
        await store.writeFile(id, p, content, { createOnly: true })
        await collab.afterWrite(id, p, content)
      })
      history.noteChange(id, ctx.userId, 'mcp')
      await projects.touch(id)
      await collab.treeChanged(id)
      return { path: p, sha256: digest(content) }
    },
  },
  {
    name: 'upload_figure', access: 'write',
    description: 'Add a user-provided PNG, JPEG or PDF figure as a new file. Canonical base64, at most 4 MiB. Never replaces a file or downloads URLs.',
    input: z.strictObject({ project, path: file, base64: z.string().min(1).max(5592408) }),
    run: async (ctx, { path, base64 }) => {
      const p = projectPath(path)
      const signature = /\.png$/i.test(p) ? '89504e470d0a1a0a' : /\.jpe?g$/i.test(p) ? 'ffd8ff' : /\.pdf$/i.test(p) ? '255044462d' : null
      const data = Buffer.from(base64, 'base64')
      if (!signature || data.length > 4 * 1024 * 1024 || data.toString('base64') !== base64 ||
          data.subarray(0, signature.length / 2).toString('hex') !== signature) throw new BadRequestError('Invalid figure data or extension')
      const id = ctx.project.id
      const { store, collab, history, projects } = ctx.deps
      await beforeChange(ctx)
      await collab.mutate(id, async () => {
        await ctx.recheck()
        await store.writeFile(id, p, data, { createOnly: true })
      })
      history.noteChange(id, ctx.userId, 'mcp')
      await projects.touch(id)
      await collab.treeChanged(id)
      return { path: p, bytes: data.length, sha256: digest(data) }
    },
  },
  {
    name: 'move_file', access: 'write',
    description: 'Move or rename one source, PNG, JPEG or PDF within the draft without changing extension or overwriting. Follows the main file and live editor. Update TeX references separately.',
    input: z.strictObject({ project, from: file, to: file, sha256 }),
    run: async (ctx, { from, to, sha256 }) => {
      const src = documentPath(from), dest = documentPath(to)
      if (src === dest || path.extname(src).toLowerCase() !== path.extname(dest).toLowerCase()) {
        throw new BadRequestError('Choose a different path with the same extension')
      }
      if (/\.(tex|ltx)$/i.test(dest)) rootPath(dest)
      const id = ctx.project.id
      const { collab, store, projects, references, linkedFiles, history } = ctx.deps
      await beforeChange(ctx)
      await collab.mutate(id, async () => {
        // Same hooks as projects/file-ops.ts, with a single-file precondition checked under the lock.
        if (digest(await readBytes(ctx, src)) !== sha256) throw new ConflictError('File changed. Read it again before moving')
        await ctx.recheck()
        await store.move(id, src, dest)
        await projects.followMove(id, src, dest)
        await references.followMove(id, src, dest)
        await linkedFiles.followMove(id, src, dest)
        await collab.afterMove(id, src, dest)
      })
      history.noteChange(id, ctx.userId, 'mcp')
      return { from: src, to: dest }
    },
  },
  {
    name: 'set_build_settings', access: 'write',
    description: 'Set the main .tex/.ltx file and engine. Copy both expected values from list_files to avoid overwriting another editor’s settings.',
    input: z.strictObject({ project, root_file: file, engine: EngineSetting, expected_root_file: file, expected_engine: EngineSetting }),
    run: async (ctx, { root_file, engine, expected_root_file, expected_engine }) => {
      const id = ctx.project.id
      const rootFile = rootPath(root_file)
      const { collab, db } = ctx.deps
      await collab.mutate(id, async () => {
        sourceText(await readBytes(ctx, rootFile))
        await ctx.recheck()
        // Also protect against concurrent editor PATCH requests, which don't take the file lock.
        const [updated] = await db.update(projects).set({ rootFile, engine }).where(and(
          eq(projects.id, id), eq(projects.rootFile, expected_root_file), eq(projects.engine, expected_engine),
        )).returning({ id: projects.id })
        if (!updated) throw new ConflictError('Build settings changed. Check list_files again')
      })
      await collab.treeChanged(id)
      return { root_file: rootFile, engine }
    },
  },
]
