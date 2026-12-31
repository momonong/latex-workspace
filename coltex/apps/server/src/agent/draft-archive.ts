import type { Entry } from 'yauzl'
import { BadRequestError } from '../errors.ts'
import type { ProjectContent } from '../projects/service.ts'
import { detectMainFile, readProjectZip } from '../projects/zip.ts'
import { rootPath } from './document-source.ts'
import { cleanPath } from '../storage/paths.ts'

const MiB = 1024 * 1024
const zipLimits = { maxEntries: 256, maxFileBytes: 4 * MiB, maxTotalBytes: 12 * MiB }
export const maxBase64Length = Math.ceil(4 * MiB / 3) * 4

// Source, bibliography, graphics and documentation only. This is an import policy,
// not a TeX sandbox: never execute or compile the supplied content here.
const supported = /\.(tex|bib|cls|sty|bst|bbx|cbx|lbx|def|cfg|clo|ltx|tikz|pgf|txt|md|csv|tsv|dat|png|jpe?g|pdf|eps)$/i

function checkPaths() {
  const files = new Set<string>()
  const directories = new Set<string>()
  return (path: string, directory: boolean) => {
    const parts = path.split('/')
    if (Buffer.byteLength(path) > 512 || parts.length > 16 || /[\\:\p{Cc}\p{Cf}]/u.test(path) ||
        parts.some(part => !part || part.startsWith('.') || part.endsWith('.') || part.trim() !== part ||
          Buffer.byteLength(part) > 255 || part.endsWith('.coltex-tmp')) || cleanPath(path) !== path) {
      throw new BadRequestError('Unsafe template ZIP path')
    }
    if (!directory && !supported.test(path)) throw new BadRequestError('Unsupported template file type')
    const key = path.normalize('NFC').toLowerCase()
    if (files.has(key) || (!directory && directories.has(key))) throw new BadRequestError('Conflicting template ZIP paths')
    for (let i = key.indexOf('/'); i !== -1; i = key.indexOf('/', i + 1)) {
      const parent = key.slice(0, i)
      if (files.has(parent)) throw new BadRequestError('Conflicting template ZIP paths')
      directories.add(parent)
    }
    if (directory) directories.add(key)
    else files.add(key)
  }
}

function checkEntries() {
  const check = checkPaths()
  return (entry: Entry) => {
    const directory = entry.fileName.endsWith('/')
    const mode = (entry.externalFileAttributes >>> 16) & 0o170000
    if (entry.isEncrypted() || (mode && mode !== (directory ? 0o040000 : 0o100000))) {
      throw new BadRequestError('Template ZIP requires ordinary unencrypted files and directories')
    }
    check(directory ? entry.fileName.slice(0, -1) : entry.fileName, directory)
  }
}

export function validateTemplateFiles(files: Map<string, Buffer>, rootFile: string) {
  const check = checkPaths()
  if (!files.has(rootPath(rootFile)) || files.size > zipLimits.maxEntries) throw new BadRequestError('Invalid template main file or too many files')
  let remaining = zipLimits.maxTotalBytes
  for (const [path, bytes] of files) {
    remaining -= bytes.length
    if (bytes.length > zipLimits.maxFileBytes || remaining < 0) throw new BadRequestError('Template files too large')
    check(path, false)
  }
  return { files, rootFile }
}

export async function readTemplateArchive(encoded: string, main?: string): Promise<ProjectContent> {
  if (!encoded || encoded.length > maxBase64Length) throw new BadRequestError('Expected a ZIP up to 4 MiB')
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.length > 4 * MiB || bytes.toString('base64') !== encoded) throw new BadRequestError('Expected canonical base64 ZIP up to 4 MiB')
  const { files, folders, warnings } = await readProjectZip(bytes, zipLimits, { validateEntry: checkEntries() })
  if (warnings.length) throw new BadRequestError('Template ZIP contains duplicates or symbolic links')
  const rootFile = main ?? detectMainFile(files)
  if (!rootFile || !/\.tex$/i.test(rootFile) || !files.has(rootFile)) {
    throw new BadRequestError('Choose an existing .tex main file relative to the extracted template root')
  }
  return { files, folders, rootFile: rootPath(rootFile) }
}
