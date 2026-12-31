import { isUtf8 } from 'node:buffer'
import { ConvertOptions, DraftBody, EngineSetting, ProjectId, VersionId, type ProjectMeta } from '@coltex/shared'
import { createTwoFilesPatch } from 'diff'
import { z } from 'zod'
import { BadRequestError, ForbiddenError, NotFoundError } from '../errors.ts'
import { isSource, visiblePath } from './document-source.ts'
import { conversionTarget, convertCopy } from './conversion.ts'
import { maxBase64Length, readTemplateArchive } from './draft-archive.ts'
import type { AgentTool } from './types.ts'

type Context = Parameters<AgentTool['run']>[0]
const name = z.string().trim().min(1).max(200).regex(/^[^\p{Cc}\p{Cf}]+$/u)
const namedDraft = DraftBody.extend({ project: ProjectId })
const maxBytes = 64 * 1024 * 1024

function summary({ id, name, draft, rootFile, engine }: ProjectMeta) {
  return { id, name, label: draft?.label, rootFile, engine }
}

async function created(ctx: Context, project: ProjectMeta, kind: 'copy' | 'create' | 'import' | 'convert') {
  await ctx.authorizeNew(project.id)
  await ctx.deps.history.record(project.id, kind, [ctx.userId])
  return summary(project)
}

// Like the editor's copy action, flush and read under the source lock. Never
// nest locks, even when two callers compare the same drafts in opposite order.
export async function snapshot(ctx: Pick<Context, 'deps' | 'resolve'>, id: string, path?: string, version?: string) {
  const { collab, store } = ctx.deps
  return collab.mutate(id, async () => {
    const project = await ctx.resolve(id)
    const tree = version ? { files: await ctx.deps.history.files(id, version), folders: [] } : await store.listTree(id)
    const entries = path ? tree.files.filter(f => f.path === path) : tree.files
    if (entries.length > 2048 || (!path && tree.folders.length > 2048)) {
      throw new BadRequestError('Too many entries for a full draft snapshot')
    }
    const files = new Map<string, Buffer>()
    let remaining = maxBytes
    for (const f of entries) {
      if (f.size > remaining) throw new BadRequestError('Draft snapshot exceeds 64 MiB')
      const bytes = version ? await ctx.deps.history.readFile(id, version, f.path) : await store.readFile(id, f.path)
      if (!bytes) throw new BadRequestError('Snapshot file missing')
      remaining -= bytes.length
      if (remaining < 0) throw new BadRequestError('Draft snapshot exceeds 64 MiB')
      files.set(f.path, bytes)
    }
    if (version && !files.has(project.rootFile)) throw new BadRequestError('Snapshot does not contain the current main file')
    return { project, files, folders: tree.folders }
  })
}

function sameFamily(from: ProjectMeta, to: ProjectMeta) {
  if (from.id === to.id || !from.draft || from.draft.group !== to.draft?.group) {
    throw new BadRequestError('Choose two distinct, authorized drafts of the same project')
  }
}

function patch(path: string, left: Buffer = Buffer.alloc(0), right: Buffer = Buffer.alloc(0)) {
  if (!isSource(path) || !isUtf8(left) || !isUtf8(right)) return { omitted: 'binary' }
  if (left.length + right.length > 256 * 1024) return { omitted: 'size' }
  const diff = createTwoFilesPatch('before', 'after', left.toString(), right.toString(), undefined, undefined,
    { context: 3, maxEditLength: 1000, timeout: 100 })
  if (diff === undefined || diff.length > 24_000) return { omitted: 'diff limit' }
  return { diff }
}

async function compare(ctx: Context, other: string, path?: string, offset = 0) {
  // A family id is never a capability. Check both grants before reading either tree.
  sameFamily(ctx.project, await ctx.resolve(other))
  const from = await snapshot(ctx, ctx.project.id, path)
  const to = await snapshot(ctx, other, path)
  sameFamily(from.project, to.project)
  await ctx.recheck()
  await ctx.resolve(other)
  const paths = new Set([...from.files.keys(), ...to.files.keys()].filter(visiblePath))
  if (path && !paths.size) throw new NotFoundError('File not found in either draft')
  const changes = []
  for (const file of [...paths].sort()) {
    const before = from.files.get(file)
    const after = to.files.get(file)
    if (before && after && before.equals(after)) continue
    changes.push({
      path: file,
      status: !before ? 'added' : !after ? 'deleted' : 'modified',
      beforeBytes: before?.length ?? null,
      afterBytes: after?.length ?? null,
      ...(path ? patch(path, before, after) : {}),
    })
  }
  const start = path ? 0 : offset
  const end = start + 50
  return {
    from: summary(from.project), to: summary(to.project),
    changedFiles: changes.length, changes: changes.slice(start, end),
    nextOffset: end < changes.length ? end : null,
  }
}

export const draftTools: AgentTool[] = [
  {
    name: 'create_draft', access: 'fork',
    description: 'Owner only. Fork synchronized files, folders and settings into a private editable draft (e.g. label B). Optionally use files from a history version with current settings (no empty folders). No members, reviews or builds copied. Limit 64 MiB, 2048 files and 2048 folders.',
    input: namedDraft.extend({ version: VersionId.optional() }),
    async run(ctx, { label, version }) {
      if (ctx.role !== 'owner') throw new ForbiddenError('Owner required')
      const { project, files, folders } = await snapshot(ctx, ctx.project.id, undefined, version)
      await ctx.recheck()
      const draft = await ctx.deps.projects.create(ctx.userId, project.name, project.engine, {
        files, folders, rootFile: project.rootFile,
      }, { spellCheckLanguage: project.spellCheckLanguage, fork: { source: project.id, label } })
      const result = await created(ctx, draft, 'copy')
      await ctx.deps.collab.treeChanged(project.id)
      return result
    },
  },
  {
    name: 'convert_to_template', access: 'convert',
    description: 'Owner and template consent required. Convert a synchronized copy into a NEW private draft using a publisher target (e.g. ieee-conference or acm-sigconf), a template ZIP or {templateDraft: id} of a separately authorized template owned by the user. Same limits as import_template_zip. Inspect changes, metadata, macros and citations and compile the copy. Never replaces the original.',
    input: namedDraft.extend({ target: z.union([conversionTarget, z.strictObject({ templateDraft: ProjectId })]), options: ConvertOptions.optional() }),
    async run(ctx, { label, target, options }) {
      if (ctx.role !== 'owner') throw new ForbiddenError('Owner required')
      const { project, files, folders } = await snapshot(ctx, ctx.project.id)
      let template = target
      if (target.templateDraft) {
        const id = target.templateDraft
        if (id === project.id || (await ctx.resolve(id)).ownerId !== ctx.userId) throw new ForbiddenError('Choose another authorized template')
        const copy = await snapshot(ctx, id)
        template = { files: copy.files, rootFile: copy.project.rootFile }
      }
      const report = await convertCopy(files, project.rootFile, template, options ?? {})
      if (target.templateDraft && (await ctx.resolve(target.templateDraft)).ownerId !== ctx.userId) throw new ForbiddenError('Owner required')
      await ctx.recheck()
      const draft = await ctx.deps.projects.create(ctx.userId, project.name, project.engine,
        { files, folders, rootFile: project.rootFile },
        { spellCheckLanguage: project.spellCheckLanguage, fork: { source: project.id, label } })
      const result = await created(ctx, draft, 'convert')
      await ctx.deps.collab.treeChanged(project.id)
      return { ...result, ...report }
    },
  },
  {
    name: 'rename_draft', access: 'write',
    description: 'Owner only. Change the editable version label within its family. Keeps the project title and files.',
    input: namedDraft,
    async run(ctx, { label }) {
      if (ctx.role !== 'owner') throw new ForbiddenError('Owner required')
      await ctx.recheck()
      const project = await ctx.deps.projects.renameDraft(ctx.project.id, ctx.userId, label)
      await ctx.deps.collab.treeChanged(project.id)
      return summary(project)
    },
  },
  {
    name: 'compare_drafts', access: 'read',
    description: 'Compare synchronized files from project to other, two authorized drafts of the same family read in sequence. Returns 50 changed paths per page, or a bounded unified text diff for one exact path. Excludes empty folders.',
    input: z.strictObject({
      project: ProjectId, other: ProjectId,
      path: z.string().min(1).max(4096).optional(), offset: z.int().min(0).optional(),
    }),
    run: (ctx, { other, path, offset }) => compare(ctx, other, path, offset),
  },
  {
    name: 'save_snapshot', access: 'write',
    description: 'Label the current synchronized source in this draft’s history. Unchanged files reuse the last version. No new editable draft or review edition.',
    input: z.strictObject({ project: ProjectId, name }),
    async run(ctx, args) {
      await ctx.recheck()
      const { id, versionId, name } = await ctx.deps.history.addLabel(ctx.project.id, ctx.userId, args.name)
      return { labelId: id, versionId, name }
    },
  },
  {
    name: 'list_templates', access: 'templates',
    description: 'List bundled starting points including ieee-conference and acm-sigconf. Excludes all user and shared templates.',
    input: z.strictObject({}),
    async run(ctx) {
      return (await ctx.deps.templates.listBuiltins()).map(({ id, name, description, field }) => ({ id, name, description, field }))
    },
  },
  {
    name: 'create_from_template', access: 'templates',
    description: 'Create a new private project from a bundled template ID returned by list_templates. Does not publish, compile or replace any draft.',
    input: z.strictObject({ template: z.string().min(1).max(64), name, engine: EngineSetting.optional() }),
    async run(ctx, { template, name, engine }) {
      const content = await ctx.deps.templates.builtinContents(template)
      if (!content) throw new NotFoundError('Built-in template not found')
      await ctx.recheck()
      const project = await ctx.deps.projects.create(ctx.userId, name, engine ?? content.engine, content)
      return created(ctx, project, 'create')
    },
  },
  {
    name: 'import_template_zip', access: 'templates',
    description: 'Create a private project from a user-authorized base64 ZIP of TeX sources, bibliography and figures. No URLs, hidden paths, scripts, links or nested archives. Max 4 MiB ZIP, 256 entries, 4 MiB/file, 12 MiB expanded. Optional rootFile is relative to the extracted root after stripping a single enclosing folder. No compile or publish.',
    input: z.strictObject({
      name, zipBase64: z.string().min(1).max(maxBase64Length),
      rootFile: z.string().min(1).max(512).optional(), engine: EngineSetting.optional(),
    }),
    async run(ctx, { name, zipBase64, rootFile, engine }) {
      const content = await readTemplateArchive(zipBase64, rootFile)
      await ctx.recheck()
      const project = await ctx.deps.projects.create(ctx.userId, name, engine ?? 'auto', content)
      return created(ctx, project, 'import')
    },
  },
]
