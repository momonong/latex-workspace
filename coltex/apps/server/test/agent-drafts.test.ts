import assert from 'node:assert/strict'
import { buffer } from 'node:stream/consumers'
import { test } from 'node:test'
import yazl from 'yazl'
import { z } from 'zod'
import { convertCopy } from '../src/agent/conversion.ts'
import { draftTools } from '../src/agent/drafts.ts'
import { readTemplateArchive } from '../src/agent/draft-archive.ts'
import { BadRequestError, ForbiddenError, NotFoundError } from '../src/errors.ts'
import type { ProjectContent } from '../src/projects/service.ts'
import { TemplateService } from '../src/projects/templates.ts'

const project = 'draftOne'
const other = 'draftTwo'
const source = {
  id: project, name: 'Geometry', ownerId: 'owner', engine: 'xelatex', rootFile: 'lesson.tex',
  draft: { group: 'draftSet', label: 'A' }, spellCheckLanguage: 'en_GB',
}
const second = { ...source, id: other, draft: { ...source.draft, label: 'B' } }
type Context = Parameters<typeof draftTools[number]['run']>[0]

function fixture() {
  const events: string[] = []
  const trees: Record<string, Record<string, string>> = {
    [project]: { 'lesson.tex': 'circle\n', 'a.png': 'x', 'removed.tex': '', 'same.txt': 'ok' },
    [other]: { 'lesson.tex': 'square\n', 'a.png': 'y', 'added.tex': '', 'same.txt': 'ok' },
  }
  let locked = ''
  const creations: { content: ProjectContent; options: unknown }[] = []
  const ctx = {
    userId: 'owner', role: 'owner', project: source,
    async recheck() { events.push('recheck') },
    async resolve(id: string) {
      if (id === project) return source
      if (id === other) return second
      throw new ForbiddenError('Owner required')
    },
    async authorizeNew(id: string) { events.push('authorize:' + id) },
    deps: {
      collab: {
        async mutate(id: string, fn: () => Promise<unknown>) {
          assert.equal(locked, '')
          locked = id
          events.push('flush:' + id)
          try { return await fn() } finally { locked = '' }
        },
        async treeChanged(id: string) { events.push('tree:' + id) },
      },
      store: {
        async listTree(id: string) {
          assert.equal(locked, id)
          const files = Object.entries(trees[id]!).map(([path, data]) => ({ path, size: data.length }))
          return { files, folders: ['empty'] }
        },
        async readFile(id: string, path: string) {
          assert.equal(locked, id)
          return Buffer.from(trees[id]![path]!)
        },
      },
      projects: {
        async create(userId: string, name: string, engine: string, content: ProjectContent, options: unknown) {
          assert.equal(locked, '')
          assert.equal(userId, 'owner')
          events.push('create:' + name + ':' + engine)
          creations.push({ content, options })
          return { ...second, name, engine, rootFile: content.rootFile }
        },
        async renameDraft(id: string, userId: string, label: string) {
          events.push('rename:' + id + ':' + userId + ':' + label)
          return { ...source, draft: { ...source.draft, label } }
        },
      },
      history: {
        async record(id: string, kind: string) { events.push(kind + ':' + id) },
        async addLabel(id: string, userId: string, name: string) {
          events.push('snapshot:' + id + ':' + userId)
          return { id: 7, versionId: 'version1', name, createdBy: userId }
        },
      },
      // No database, storage or collaborative project is available for template reads.
      templates: new TemplateService({} as never, {} as never, {} as never),
    },
  } as unknown as Context
  async function call(name: string, args: unknown) {
    const tool = draftTools.find(t => t.name === name)!
    return tool.run(ctx, tool.input.parse(args))
  }
  return { ctx, events, creations, call }
}

test('draft tools expose strict MCP schemas and reject project overrides and private template selectors', () => {
  for (const tool of draftTools) {
    const schema = z.toJSONSchema(tool.input, { io: 'input' })
    assert.equal(schema.type, 'object')
    assert.equal(schema.additionalProperties, false)
    assert.equal(Object.hasOwn(schema.properties!, 'project'), tool.access !== 'templates')
  }
  const fork = draftTools.find(t => t.name === 'create_draft')!
  assert.equal(fork.access, 'fork')
  assert.equal(fork.input.safeParse({ project, label: 'B', group: 'other' }).success, false)
  assert.equal(fork.input.safeParse({ project, label: 'bad\u200d' }).success, false)
  assert.equal(draftTools.find(t => t.name === 'rename_draft')!.access, 'write')
})

test('fork copies the locked tree, empty folders and settings, then scopes only the newly created project', async () => {
  const { call, events, creations } = fixture()
  await call('create_draft', { project, label: ' B ' })
  assert.deepEqual(events, ['flush:draftOne', 'recheck', 'create:Geometry:xelatex', 'authorize:draftTwo', 'copy:draftTwo', 'tree:draftOne'])
  const { content, options } = creations[0]!
  assert.deepEqual(options, { spellCheckLanguage: 'en_GB', fork: { source: project, label: 'B' } })
  assert.deepEqual(content.folders, ['empty'])
  assert.equal(content.rootFile, 'lesson.tex')
  assert.equal(content.files.get('lesson.tex')?.toString(), 'circle\n')
  assert.equal(content.files.get('a.png')?.toString(), 'x')
})

test('owner-only rename uses NFC, and history label does not fork or reveal the author', async () => {
  const { call, ctx, events, creations } = fixture()
  await call('rename_draft', { project, label: ' e\u0301 ' })
  assert.deepEqual(events, ['recheck', 'rename:draftOne:owner:é', 'tree:draftOne'])
  const editor = { ...ctx, role: 'editor' as const }
  for (const name of ['create_draft', 'rename_draft']) {
    await assert.rejects(draftTools.find(t => t.name === name)!.run(editor, { project, label: 'B' }), ForbiddenError)
  }
  assert.deepEqual(await call('save_snapshot', { project, name: ' First pass ' }),
    { labelId: 7, versionId: 'version1', name: 'First pass' })
  assert.equal(events.at(-1), 'snapshot:draftOne:owner')
  assert.equal(creations.length, 0)
})

test('revoked grants block writes even after loading the source', async () => {
  const { ctx, call, creations, events } = fixture()
  ctx.recheck = async () => { throw new ForbiddenError('Owner required') }
  await assert.rejects(call('create_draft', { project, label: 'B' }), ForbiddenError)
  await assert.rejects(call('create_from_template', { template: 'article', name: 'Proof' }), ForbiddenError)
  assert.equal(creations.length, 0)
  assert.deepEqual(events, ['flush:draftOne'])
})

test('comparison resolves both grants and rejects unauthorized, identical or unrelated drafts before opening files', async () => {
  const { ctx, call, events } = fixture()
  await assert.rejects(call('compare_drafts', { project, other: 'unlisted' }), ForbiddenError)
  await assert.rejects(call('compare_drafts', { project, other: project }), BadRequestError)
  ctx.resolve = async () => ({ ...ctx.project, id: other, draft: undefined })
  await assert.rejects(call('compare_drafts', { project, other }), BadRequestError)
  assert.deepEqual(events, [])
})

test('comparison distinguishes same-size edits, empty files and binary data, with focused text diff only on request', async () => {
  const { call } = fixture()
  const compare = (path?: string) => call('compare_drafts', { project, other, path })
  const result = await compare() as { changes: { path: string; status: string }[] }
  assert.deepEqual(result.changes.map(c => [c.path, c.status]), [
    ['a.png', 'modified'], ['added.tex', 'added'], ['lesson.tex', 'modified'], ['removed.tex', 'deleted'],
  ])
  assert.doesNotMatch(JSON.stringify(result), /circle|square/)
  const text = await compare('lesson.tex') as { changes: { diff: string }[] }
  assert.match(text.changes[0]!.diff, /-circle\n\+square/)
  assert.match(JSON.stringify(await compare('a.png')), /"omitted":"binary"/)
  await assert.rejects(compare('../lesson.tex'), NotFoundError)
})

test('bundled conference starters need no database; unknown IDs never fall back to user projects', async () => {
  const { call, creations, events } = fixture()
  const list = await call('list_templates', {}) as { id: string }[]
  for (const [template, command] of [['ieee-conference', '\\documentclass[conference]{IEEEtran}'], ['acm-sigconf', '\\documentclass[sigconf]{acmart}']] as const) {
    assert.ok(list.some(t => t.id === template))
    await call('create_from_template', { template, name: 'Geometry' })
    assert.ok(creations.at(-1)!.content.files.get('main.tex')!.toString().includes(command))
    assert.deepEqual(events.slice(-2), ['authorize:draftTwo', 'create:draftTwo'])
  }
  await assert.rejects(call('create_from_template', { template: 'private', name: 'Test' }), NotFoundError)
  assert.equal(creations.length, 2)
})

async function zip(entries: Array<[string, string | Buffer, number?]>) {
  const archive = new yazl.ZipFile()
  for (const [path, data, mode] of entries) archive.addBuffer(Buffer.from(data), path, { mode })
  archive.end()
  return (await buffer(archive.outputStream)).toString('base64')
}

test('custom conference ZIP applies its layout to a detached source and excludes sample text', async () => {
  const archive = await zip([['sample.tex', '\\documentclass[twocolumn]{article}\n\\begin{document}\nSample only.\n\\end{document}']])
  const files = new Map([['main.tex', Buffer.from('\\documentclass{article}\n\\begin{document}\nCircle perimeter.\n\\end{document}')]])
  const result = await convertCopy(files, 'main.tex', { zipBase64: archive }, {})
  const output = files.get('main.tex')!.toString()
  assert.match(output,/twocolumn/)
  assert.match(output,/Circle perimeter/)
  assert.doesNotMatch(output,/Sample only/)
  assert.equal(result.needsReview,true)
  await assert.rejects(readTemplateArchive(await zip([['-args.tex','x']]), '-args.tex'), BadRequestError)
})

test('import extracts a private project with a TeX root and never publishes or compiles', async () => {
  const { call, events, creations } = fixture()
  const zipBase64 = await zip([['bundle/sample.tex', '\\documentclass{sample}'], ['bundle/sample.cls', '% class']])
  await call('import_template_zip', { name: 'Workshop', zipBase64 })
  assert.deepEqual(events, ['recheck', 'create:Workshop:auto', 'authorize:draftTwo', 'import:draftTwo'])
  assert.deepEqual([...creations[0]!.content.files.keys()], ['sample.tex', 'sample.cls'])
  assert.equal(creations[0]!.content.rootFile, 'sample.tex')
  await assert.rejects(readTemplateArchive(zipBase64, 'other.tex'), BadRequestError)
  await assert.rejects(readTemplateArchive(zipBase64 + '!'), BadRequestError)
})

test('reject the entire ZIP on aliases, links, unsafe paths, conflicting entries or unsupported files', async () => {
  const { call, creations } = fixture()
  for (const entry of ['MAIN.tex', 'main.tex', 'main.tex/x.tex', 'x//text.tex', '.hidden/text.tex', 'data/fig:abs.tex', 'script.sh', 'nested.zip']) {
    const zipBase64 = await zip([['main.tex', 'source'], [entry, 'collision']])
    await assert.rejects(call('import_template_zip', { name: 'Bad', zipBase64 }), BadRequestError)
  }
  const link = await zip([['main.tex', 'target', 0o120777]])
  await assert.rejects(readTemplateArchive(link), BadRequestError)
  const encoded = await zip([['ok/main.tex', 'source']])
  const traversal = Buffer.from(encoded, 'base64').toString('latin1').replaceAll('ok/main.tex', '../main.tex')
  await assert.rejects(readTemplateArchive(Buffer.from(traversal, 'latin1').toString('base64')), BadRequestError)
  await assert.rejects(readTemplateArchive(await zip([['refs.bib', '']])), BadRequestError)
  assert.equal(creations.length, 0)
})

test('entry count, individual and cumulative expansion limits are enforced on compressed files', async () => {
  const block = Buffer.alloc(4 * 1024 * 1024)
  await assert.rejects(readTemplateArchive(await zip([['main.tex', Buffer.alloc(block.length + 1)]])), /larger than/)
  await assert.rejects(readTemplateArchive(await zip([['main.tex', 'x'], ['a.pdf', block], ['b.pdf', block], ['c.pdf', block]])), /expands/)
  await assert.rejects(readTemplateArchive(await zip(Array.from({ length: 257 }, (_, i) => [i + '.tex', '']))), /entries/)
})
