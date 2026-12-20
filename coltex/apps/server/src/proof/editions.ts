// LaTeX Workspace · 2026-12-20. Only this module builds new, immutable editions.
import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { buffer } from 'node:stream/consumers'
import type { ProjectMeta, ProofEdition } from '@coltex/shared'
import { OUTPUT } from '@coltex/shared'
import type { Deps } from '../deps.ts'
import { engineFor } from '../projects/engine.ts'
import { buildProjectZip } from '../projects/zip.ts'
import { config } from '../config.ts'
import { BadRequestError, ConflictError } from '../errors.ts'
import { projectText } from './text.ts'

export const key = () => randomBytes(15).toString('hex')
export const digest = (b: string | Buffer) => createHash('sha256').update(b).digest('hex')
const maxBytes = 80 * 1024 ** 2
const maxText = 2 * 1024 ** 2

/** All source files for a build, only TeX and its stable ids for a comparison.
 * The lock covers the flush and capture. The compiler never reads the author's live tree. */
export async function capture(deps: Deps, project: ProjectMeta, all: boolean) {
  const { collab, store } = deps
  const { id, rootFile } = project
  return collab.mutate(id, async () => {
    const tree = await store.listTree(id)
    const files = new Map<string,Buffer>()
    const tex = new Map<string,{text:string;doc:string}>()
    let bytes = 0, textBytes = 0
    const ids = new Map((await collab.listDocs(id)).map(x=>[x.path,x.id]))
    for (const f of tree.files) {
      const eligible = /\.(?:tex|ltx)$/i.test(f.path)
      if (!all && !eligible) continue
      bytes += f.size
      if (bytes > maxBytes || (eligible && (textBytes += f.size) > maxText))
        throw new BadRequestError('Edition limit: 80 MiB project and 2 MiB TeX')
      const data = await store.readFile(id, f.path)
      if (all) files.set(f.path, data)
      if (!eligible) continue
      const text = data.toString('utf8')
      if (!Buffer.from(text).equals(data) || text.includes('\0'))
        throw new BadRequestError('Review requires UTF-8 TeX files')
      const doc = ids.get(f.path) ?? (all ? await collab.resolveDoc(id,f.path) : '')
      tex.set(f.path,{text,doc})
    }
    const view = projectText(rootFile,tex)
    return {files, folders:tree.folders, tex, ...view}
  })
}

let building = false
export async function publish(deps: Deps, project: ProjectMeta, userId: string, name: string) {
  if (building) throw new ConflictError('An edition is already compiling')
  building = true
  const id = key()
  const {db, store, queue, projects} = deps
  try {
    const {files, folders, blocks, segments} = await capture(deps,project,true)
    const rootFile = project.rootFile
    if (!files.has(rootFile)) throw new BadRequestError('The main file is missing')
    await store.createProject(id, files, folders)
    const engine = await engineFor(store,{...project,id})
    const built = await queue.compile({projectId:id,rootFile,engine,clean:true,draft:false,stopOnFirstError:true})
    if (built.status !== 'success' || !built.outputFiles.includes(OUTPUT.pdf) || !built.outputFiles.includes(OUTPUT.log))
      throw new ConflictError('Fix the compilation errors in the editor before sharing')
    const dir = path.join(config.outputsDir,id,built.buildId)
    const log = await readFile(path.join(dir,OUTPUT.log),'utf8')
    if (/There were undefined|Citation .+ undefined|Reference .+ undefined|Missing character:|Please \(re\)run Biber/i.test(log))
      throw new ConflictError('Fix missing references, bibliography or characters before sharing')
    const pdf = await readFile(path.join(dir,OUTPUT.pdf))
    if (pdf.length > maxBytes || !pdf.subarray(0,5).equals(Buffer.from('%PDF-')))
      throw new ConflictError('Cannot verify the PDF')
    const archive = await buffer(buildProjectZip(Array.from(files,([path,data])=>({path,data})),folders))
    await projects.requireAccess(project.id,userId,'owner')
    const info = {id,name,at:new Date().toISOString(),digest:digest(pdf),sourceDigest:digest(archive),engine,rootFile,userId}
    const result = await db.$client.query<{number:number}>(`INSERT INTO workspace_editions
       (id, project_id, number, info, blocks, segments, pdf, archive)
       SELECT $1,$2,COALESCE(max(number),0)+1,$3,$4,$5,$6,$7 FROM workspace_editions WHERE project_id=$2 RETURNING number`,
       [id, project.id, info, JSON.stringify(blocks),JSON.stringify(segments),pdf,archive])
    return {id,number:result.rows[0].number}
  } finally {
    try {
      await store.deleteProject(id)
      await queue.forget(id)
    } finally {
      building = false
    }
  }
}

export async function editions({db}: Deps, project: string, author: boolean): Promise<ProofEdition[]> {
  const result = await db.$client.query(
    "SELECT number, info FROM workspace_editions WHERE project_id=$1 ORDER BY number DESC LIMIT $2",
    [project, author ? null : 1])
  return result.rows.map(({number,info})=>({number,id:info.id,at:info.at,name:info.name,digest:info.digest}))
}
