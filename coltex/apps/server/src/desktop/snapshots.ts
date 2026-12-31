import { randomBytes } from 'node:crypto'
import { OUTPUT } from '@coltex/shared'
import { digest, exactEdit, sourcePath, sourceText } from '../agent/document-source.ts'
import { snapshot } from '../agent/drafts.ts'
import type { Deps } from '../deps.ts'
import { BadRequestError, ConflictError } from '../errors.ts'
import type { BindDraft } from '../projects/service.ts'
import { compareParagraphs } from '../projects/paragraphs.ts'
import { buildProject } from '../routes/compile.ts'
import { owner } from './queue.ts'

const maxFile = 96 * 1024

// Bind both the disclosure and the resulting fork to the same synchronized tree.
// A sibling fork can change group/label/timestamps without changing this content.
async function inspect(deps: Deps, userId: string, id: string, path: string, expected?: string) {
  if (!/\.(tex|ltx)$/i.test(sourcePath(path))) throw new BadRequestError('Select one TeX file')
  const snap = await snapshot({ deps, resolve: async key => {
    await owner(deps.db.$client, userId, key)
    return (await deps.projects.requireAccess(key, userId, 'owner')).project
  } }, id)
  const { files, folders, project } = snap
  const hash = digest(JSON.stringify([
    id, path, project.rootFile, project.engine, project.spellCheckLanguage, [...folders].sort(),
    [...files.keys()].sort().map(name => [name, digest(files.get(name)!)]),
  ]))
  if (expected !== undefined && hash !== expected) throw new ConflictError('Source changed')
  const bytes = files.get(path)
  if (!bytes || bytes.length > maxFile) throw new BadRequestError('Select a file up to 96 KiB')
  const text = sourceText(bytes)
  if (!text.trim() || /-----BEGIN [^-\r\n]*PRIVATE KEY(?: BLOCK)?-----|PuTTY-User-Key-File-/i.test(text)) {
    throw new BadRequestError('File cannot be shared')
  }
  return { ...snap, text, hash }
}

export async function capture(deps: Deps, userId: string, id: string, path: string) {
  return (await inspect(deps, userId, id, path)).hash
}

export async function readSource(deps: Deps, userId: string, id: string, path: string, hash: string) {
  return (await inspect(deps, userId, id, path, hash)).text
}

type Edit = { before: string; after: string }
export function revise(text: string, edits: Edit[]) {
  const sha = digest(text)
  const changes = edits.map(({ before, after }) => ({
    ...exactEdit(text, sha, before, after), after,
  })).sort((a, b) => b.at - a.at)
  let next = text, limit = text.length
  for (const { at, end, after } of changes) {
    if (end > limit) throw new BadRequestError('Overlapping edits')
    next = next.slice(0, at) + after + next.slice(end)
    limit = at
  }
  if (Buffer.byteLength(next) > maxFile || next === text) throw new BadRequestError('Invalid result')
  // Replay only safe paragraph replacements. Even whitespace outside a matched
  // paragraph must be byte-identical, including the original line endings.
  let replay = text
  for (const row of compareParagraphs(text, next).reverse()) {
    if (row.kind === 'same') continue
    if (row.kind !== 'replace' || row.reason) throw new BadRequestError('Unsafe paragraph')
    replay = replay.slice(0, row.at) + row.replacement + replay.slice(row.end)
  }
  if (replay !== next) throw new BadRequestError('Unexpected changes')
  return next
}

export async function createResult(deps: Deps, userId: string, id: string, path: string, hash: string,
  tool: string, edits: Edit[], bind: BindDraft) {
  const { project, files, folders, text } = await inspect(deps, userId, id, path, hash)
  files.set(path, Buffer.from(revise(text, edits)))
  const label = (tool === 'codex' ? 'Codex' : 'Claude Code') + ' · ' +
    new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC · ' + randomBytes(4).toString('hex')
  const draft = await deps.projects.create(userId, project.name, project.engine, {
    files, folders, rootFile: project.rootFile,
  }, { spellCheckLanguage: project.spellCheckLanguage, fork: { source: id, label, bind } })
  await deps.history.record(draft.id, 'copy', [userId])
  await deps.collab.treeChanged(id)
  return { draftId: draft.id, label }
}

export async function buildResult(deps: Deps, userId: string, id: string): Promise<'success' | 'failed'> {
  await owner(deps.db.$client, userId, id)
  const build = await buildProject(deps, id, userId)
  return build.status === 'success' && build.outputFiles.includes(OUTPUT.pdf) ? 'success' : 'failed'
}
