import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { documentTools } from '../src/agent/documents.ts'
import { digest, exactEdit, excerpt, rootPath, sourcePath, sourceText } from '../src/agent/document-source.ts'
import { CollabServer, type CollabOptions, TEXT_KEY } from '../src/collab/server.ts'
import { BadRequestError, ConflictError, ForbiddenError } from '../src/errors.ts'

type Context = Parameters<(typeof documentTools)[number]['run']>[0]
const project = { id: 'draft_01', engine: 'xelatex', rootFile: 'main.tex' }
const tool = (name: string) => documentTools.find(t => t.name === name)!
const call = async (ctx: Context, name: string, args: Record<string, unknown> = {}) => {
  const t = tool(name)
  return t.run(ctx, t.input.parse({ project: project.id, ...args }))
}

function fixture() {
  const files = new Map<string, Buffer>([['main.tex', Buffer.from('草稿\nChapter one')]])
  const events: string[] = []
  const store = {
    listTree: async (id: string) => {
      assert.equal(id, project.id)
      return { folders: [], files: [...files].map(([path, data]) => ({ path, size: data.length, binary: !/\.tex$|\.bib$/i.test(path) })) }
    },
    readFile: async (id: string, path: string) => {
      assert.equal(id, project.id)
      return files.get(path)!
    },
    writeFile: async (id: string, path: string, text: string, opts: { createOnly?: boolean } = {}) => {
      assert.equal(id, project.id)
      if (files.has(path) && opts.createOnly) throw new ConflictError('Already exists')
      files.set(path, Buffer.from(text))
    },
    move: async (id: string, from: string, to: string) => {
      assert.equal(id, project.id)
      if (files.has(to)) throw new ConflictError('Already exists')
      files.set(to, files.get(from)!)
      files.delete(from)
    },
  }
  const projects = {
    requireAccess: async (_id: string, _user: string, role: string) => {
      if (role !== 'editor') throw new ForbiddenError('Owner only')
      return { project, role: 'editor' }
    },
    touch: async () => { events.push('touch') },
    followMove: async () => { events.push('main') },
  }
  const ctx = {
    userId: 'editor', grantId: 'local-grant', project, role: 'editor', recheck: async () => {},
    deps: {
      projects, store, builds: {},
      references: { followMove: async () => { events.push('refs') } },
      linkedFiles: { followMove: async () => { events.push('links') } },
      collab: {
        flushProject: async () => {},
        mutate: async (_id: string, fn: () => Promise<void>) => fn(),
        afterWrite: async () => { events.push('write') },
        afterMove: async () => { events.push('move') },
        treeChanged: async () => { events.push('tree') },
      },
      history: {
        checkpoint: async () => { events.push('checkpoint'); return '1'.repeat(40) },
        noteChange: (id: string, user: string, kind: string) => {
          assert.deepEqual([id, user, kind], [project.id, 'editor', 'mcp'])
          events.push('history')
        },
      },
    },
  } as unknown as Context
  return { ctx, files, events, store, projects }
}

test('all document tools require an explicit draft and strict JSON-schema inputs', () => {
  const writes = documentTools.filter(t => t.access === 'write').map(t => t.name)
  assert.deepEqual(writes.sort(), ['create_file', 'edit_file', 'move_file', 'set_build_settings', 'upload_figure'])
  for (const t of documentTools) {
    const schema = z.toJSONSchema(t.input, { io: 'input' })
    assert.ok(schema.required?.includes('project'), t.name)
    assert.equal(schema.additionalProperties, false, t.name)
  }
  assert.equal(tool('search').input.safeParse({ project: project.id, query: '.', regex: true }).success, false)
  assert.equal(tool('read_file').input.safeParse({ project: project.id, path: 'main.tex', version: 'HEAD' }).success, false)
  assert.equal(tool('view_pdf_page').input.safeParse({ project: project.id, build_id: '../build', page: 1 }).success, false)
})

test('figure upload requires a matching extension and cannot replace a file', async () => {
  const {ctx, files} = fixture()
  const figure = {path:'figures/chart.png',base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}
  await assert.rejects(call(ctx, 'upload_figure', {...figure,path:'chart.pdf'}), BadRequestError)
  await assert.rejects(call(ctx, 'upload_figure', {...figure,path:'chart.tex'}), BadRequestError)
  await call(ctx, 'upload_figure', figure)
  assert.equal(files.get(figure.path)!.toString('base64'),figure.base64)
  await assert.rejects(call(ctx,'upload_figure',figure), ConflictError)
})

test('canonical names only, no scripts, hidden paths, option-like main files, lossy UTF-8 or fuzzy/overlapping edits', () => {
  for (const p of ['/file.tex', 'a/../main.tex', 'a//file.tex', 'a\\file.tex', 'a/.git/file.tex', 'a/.latexmkrc', 'a.lua', 'a\0.tex']) {
    assert.throws(() => sourcePath(p), BadRequestError)
  }
  assert.equal(rootPath('章節/論文 (2).tex'), '章節/論文 (2).tex')
  assert.throws(() => rootPath('-option.tex'), BadRequestError)
  assert.throws(() => sourceText(Buffer.from([0xff])), BadRequestError)
  assert.throws(() => exactEdit('aaa', digest('aaa'), 'aa', 'b'), ConflictError)
  assert.throws(() => exactEdit('A  B', digest('A  B'), 'A B', 'C'), ConflictError)
  assert.throws(() => exactEdit('A  B', digest('A B'), 'A', 'C'), ConflictError)
  assert.throws(() => exactEdit('abc', digest('abc'), '', 'new'), ConflictError)
  assert.equal(exactEdit('', digest(''), '', 'new').sha256, digest('new'))
  const part = excerpt('a🌙b', 0, 2)
  assert.equal(part.text, 'a')
  assert.equal(part.next_offset, 1)
  assert.equal(excerpt('a🌙b', 1, 3).text, '🌙b')
  assert.throws(() => excerpt('a🌙b', 2, 2), BadRequestError)
})

test('a live Yjs conflict or a revoked grant never overwrites text and proof acceptance stays owner-only', async t => {
  const { ctx, files, store, projects, events } = fixture()
  const docs = {
    resolve: async () => 'doc',
    get: async () => ({ id: 'doc', path: 'main.tex', projectId: project.id }),
    saveState: async () => {},
  }
  const server = new CollabServer({ docs, store, projects } as unknown as CollabOptions)
  ctx.deps.collab = server
  const editor = await server.hocuspocus.openDirectConnection(project.id + '/doc')
  t.after(async () => { await editor.disconnect(); await server.close() })
  const live = editor.document!.getText(TEXT_KEY)
  const initial = live.toString()
  assert.equal(initial, '草稿\nChapter one')
  const args = { path: 'main.tex', sha256: digest(initial), old_text: 'one', new_text: 'two' }
  await call(ctx, 'edit_file', args)
  assert.equal(live.toString(), '草稿\nChapter two')
  assert.equal(files.get('main.tex')!.toString(), live.toString())
  assert.deepEqual(events.filter(e => e === 'checkpoint' || e === 'history'), ['checkpoint', 'history'])
  await assert.rejects(call(ctx, 'edit_file', args), ConflictError)
  const expected = live.toString()
  await assert.rejects(server.patchProse(project.id, 'doc', 'editor', expected, 0, 2, '新稿'), ForbiddenError)
  let checks = 0
  const patched = await server.patchAgentText(project.id, 'main.tex', 'editor', expected, 0, 2, '新稿', async () => {
    if (++checks === 2) live.insert(0, '% live\n')
  })
  assert.equal(patched, false)
  assert.equal(live.toString(), '% live\n' + expected)
  await server.flushProject(project.id)
  checks = 0
  await assert.rejects(server.patchAgentText(project.id, 'main.tex', 'editor', live.toString(), 0, 2, '新稿', async () => {
    if (++checks === 2) throw new ForbiddenError('Grant revoked')
  }), ForbiddenError)
  assert.equal(live.toString(), '% live\n' + expected)
})

test('create and move are scoped, refuse stale or existing destinations, and follow links and history', async () => {
  const { ctx, files, events } = fixture()
  const path = 'part.tex'
  await call(ctx, 'create_file', { path, content: 'part' })
  await assert.rejects(call(ctx, 'create_file', { path, content: 'overwrite' }), ConflictError)
  const move = { from: path, to: 'chapters/a.tex', sha256: digest('part') }
  await assert.rejects(call(ctx, 'move_file', { ...move, to: 'main.tex' }), ConflictError)
  await assert.rejects(call(ctx, 'move_file', { ...move, sha256: digest('stale') }), ConflictError)
  await assert.rejects(call(ctx, 'move_file', { ...move, to: 'a.lua' }), BadRequestError)
  await call(ctx, 'move_file', move)
  assert.equal(files.has(path), false)
  assert.equal(files.get(move.to)!.toString(), 'part')
  assert.deepEqual(events.slice(-5), ['main', 'refs', 'links', 'move', 'history'])
})

test('literal search and local bibliography scan exclude hidden files and commented citations', async () => {
  const { ctx, files } = fixture()
  files.set('main.tex', Buffer.from('x.y\n\\citep[p. 2]{a, b} % \\cite{c}\n\\nocite{*}'))
  files.set('.hidden.tex', Buffer.from('x.y \\cite{private}'))
  files.set('refs.bib', Buffer.from('@article{a,\n}\n@book(a,\n)\n@comment{b,\n}'))
  const found = await call(ctx, 'search', { query: 'x.y' }) as { matches: { path: string }[] }
  assert.deepEqual(found.matches.map(m => m.path), ['main.tex'])
  const report = await call(ctx, 'check_bibliography') as { missing: { key: string }[]; duplicates: { key: string }[] }
  assert.deepEqual(report.missing.map(m => m.key), ['b'])
  assert.deepEqual(report.duplicates.map(m => m.key), ['a'])
  files.set('bad.png', Buffer.from('<svg/>'))
  await assert.rejects(call(ctx, 'read_image', { path: 'bad.png' }), BadRequestError)
})

test('compile projects only safe diagnostic fields and PDF page requests use the authorized draft', async () => {
  const { ctx } = fixture()
  const build_id = 'build-01'
  const hidden = '/sandbox/worker-details'
  ctx.deps.builds.run = (_id, _key, start) => start()
  ctx.deps.queue = {
    ...ctx.deps.queue,
    compile: async input => {
      assert.equal(input.projectId, project.id)
      return {
        status: 'failure', buildId: build_id, outputFiles: ['output.pdf'], message: hidden, durationMs: 10,
        diagnostics: [
          { source: 'latex', level: 'warning', message: hidden, file: hidden, raw: hidden },
          { source: 'latex', level: 'error', message: 'Undefined control sequence ' + hidden, raw: hidden, content: hidden, file: 'main.tex', line: 2 },
        ],
      }
    },
    renderPage: async job => {
      assert.deepEqual(job, { projectId: project.id, buildId: build_id, page: 1 })
      return { pages: 2, png: 'image' }
    },
  }
  const result = await call(ctx, 'compile') as { has_pdf: boolean; status: string; diagnostics: { issue: string; file?: string }[] }
  assert.equal(result.status, 'failure')
  assert.equal(result.has_pdf, true)
  assert.equal(result.diagnostics[0]?.issue, 'undefined control sequence')
  assert.equal(result.diagnostics[0]?.file, 'main.tex')
  assert.ok(!JSON.stringify(result).includes(hidden))
  assert.deepEqual(await call(ctx, 'view_pdf_page', { page: 1, build_id }), { type: 'image', mimeType: 'image/png', data: 'image' })
})

test('history compares the same draft across a rename, without returning account identifiers or reading the live file', async () => {
  const { ctx } = fixture()
  const from = '1'.repeat(40), to = '2'.repeat(40)
  const change = { path: 'main.tex', from: 'draft.tex', status: 'renamed' as const }
  const history = ctx.deps.history
  history.versions = async () => ({
    versions: [{
      id: to, parent: from, at: '2026-01-01T00:00:00Z', message: 'revision', kind: 'edit',
      authors: [{ id: 'private-id', name: 'private-name' }], labels: [], changes: [change],
    }],
    more: true,
  })
  history.compare = async (id, before, after) => {
    assert.deepEqual([id, before, after], [project.id, from, to])
    return [change]
  }
  history.files = async (id, version) => {
    assert.equal(id, project.id)
    return [{ path: version === from ? 'draft.tex' : 'main.tex', size: 9 }]
  }
  history.readFile = async (id, version, path) => {
    assert.equal(id, project.id)
    assert.equal(path, version === from ? 'draft.tex' : 'main.tex')
    return Buffer.from(version === from ? 'same\nold\n' : 'same\nnew\n')
  }
  const log = await call(ctx, 'list_history') as { next_before: string }
  assert.equal(log.next_before, to)
  assert.ok(!JSON.stringify(log).includes('private-'))
  const diff = await call(ctx, 'compare_versions', { from, to, path: 'main.tex' }) as { edits: unknown[] }
  assert.deepEqual(diff.edits, [{ op: 'remove', line: 2, text: 'old\n' }, { op: 'add', line: 2, text: 'new\n' }])
  const historical = await call(ctx, 'read_file', { version: to, path: 'main.tex' }) as { text: string }
  assert.equal(historical.text, 'same\nnew\n')
})
