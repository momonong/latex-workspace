import { convertPaper, convertToTemplate, ConvertError, extractPaper, type Conversion } from '@coltex/convert'
import { ConvertTargetId, type ConvertOptions } from '@coltex/shared'
import { z } from 'zod'
import { BadRequestError } from '../errors.ts'
import { cleanPath } from '../storage/paths.ts'
import { maxBase64Length, readTemplateArchive, validateTemplateFiles } from './draft-archive.ts'
import { isSource, rootPath, sourceText, projectPath } from './document-source.ts'

export const conversionTarget = z.union([ConvertTargetId, z.strictObject({
  zipBase64: z.string().min(1).max(maxBase64Length), rootFile: z.string().max(512).optional(),
})])

// Only operate on a detached, bounded copy. Do not use the web converter's
// user-template lookup, uploads, project selectors or automatic builds here.
export async function convertCopy(files: Map<string, Buffer>, rootFile: string,
  target: z.infer<typeof conversionTarget> | { files: Map<string, Buffer>; rootFile: string }, options: ConvertOptions) {
  rootPath(rootFile)
  const texFiles: Record<string, string> = Object.create(null)
  const bibFiles: Record<string, string> = Object.create(null)
  let remaining = 4 * 1024 * 1024
  for (const [path, bytes] of files) {
    if (!isSource(path) || !/\.(tex|ltx|bib)$/i.test(path)) continue
    remaining -= bytes.length
    if (remaining < 0) throw new BadRequestError('Conversion accepts up to 4 MiB of TeX and bibliography sources')
    const table = /\.bib$/i.test(path) ? bibFiles : texFiles
    table[path] = sourceText(bytes)
  }
  const main = texFiles[rootFile]
  if (!main) throw new BadRequestError('Select a valid main file first')
  const dir = rootFile.slice(0, rootFile.lastIndexOf('/') + 1)
  const input = { rootFile, texFiles, bibFiles }
  try {
    const paper = extractPaper(main, p => {
      try { return texFiles[cleanPath(p)] ?? texFiles[cleanPath(dir + p)] }
      catch { return undefined }
    })
    let result: Conversion
    if (typeof target === 'string') {
      result = convertPaper(paper, target, options, input)
    } else {
      const tpl = 'files' in target ? validateTemplateFiles(target.files, target.rootFile) :
        await readTemplateArchive(target.zipBase64, target.rootFile)
      const root = tpl.rootFile
      const read = (path: string) => {
        const data = tpl.files.get(path)
        return data && isSource(path) ? sourceText(data) : undefined
      }
      const conv = convertToTemplate(paper, {
        name: 'files' in target ? 'Template draft' : 'ZIP', rootFile: root, main: read(root)!, paths: [...tpl.files.keys()], read,
      }, options, input)
      for (const [from, to] of Object.entries(conv.templateFiles)) {
        const bytes = tpl.files.get(from)
        if (!bytes || files.has(projectPath(to))) throw new BadRequestError('Template support file conflict. Check the ZIP and filenames.')
        files.set(to, bytes)
      }
      result = conv
    }
    const changed = Object.keys(result.files)
    for (const path of changed) {
      if (!isSource(path) || (files.has(path) && !(path in texFiles || path in bibFiles)))
        throw new BadRequestError('Unsafe or conflicting output path')
      files.set(path, Buffer.from(result.files[path]!))
    }
    if (files.size > 2048 || [...files.values()].reduce((n, b) => n + b.length, 0) > 64 * 1024 * 1024)
      throw new BadRequestError('Converted draft too large')
    return { changed: changed.slice(0, 100), notes: result.notes.slice(0, 50).map(n => ({
      level: n.level, text: n.text.slice(0, 500),
    })), needsReview: true }
  } catch (err) {
    if (err instanceof ConvertError) throw new BadRequestError('Check the document class, main file and document structure')
    throw err
  }
}
