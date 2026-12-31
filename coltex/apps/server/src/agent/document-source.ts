import { createHash } from 'node:crypto'
import { BadRequestError, ConflictError } from '../errors.ts'
import { cleanPath, isTextPath } from '../storage/paths.ts'

export const MAX_SOURCE_BYTES = 5 * 1024 * 1024
export const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

/** Require a canonical relative name. Don't silently turn an absolute/aliased path into a different file. */
export function visiblePath(path: string): boolean {
  return path.length > 0 && path.length <= 512 && path.isWellFormed()
    && !/[\p{Cc}\p{Cf}:\\]/u.test(path)
    && path.split('/').every(p => !!p && !p.startsWith('.') && !p.endsWith('.coltex-tmp') && p === p.trim())
}

export function projectPath(path: string): string {
  if (!visiblePath(path) || cleanPath(path) !== path) throw new BadRequestError('Use a project-relative path without hidden or special segments')
  return path
}

// The editor can display additional text files (scripts, settings, etc.). They are not delegated writing tools.
export function isSource(path: string): boolean {
  return visiblePath(path) && isTextPath(path) && /\.(tex|ltx|bib|cls|sty|bst|bbx|cbx|def|cfg|clo|dtx|ins|txt|md|csv|tsv|tikz|pgf|mtx|lbx)$/i.test(path)
}

export function sourcePath(path: string): string {
  if (!isSource(path)) throw new BadRequestError('Expected a visible document source, e.g. main.tex or refs.bib')
  return projectPath(path)
}

export function rootPath(path: string): string {
  // latexmk receives this path as its final argument.
  if (!/^[\p{L}\p{M}\p{N}_ .()/-]+\.(tex|ltx)$/iu.test(path) || path.startsWith('-')) {
    throw new BadRequestError('Use a .tex or .ltx main file with a plain relative name')
  }
  return sourcePath(path)
}

export function validateText(text: string): void {
  if (text.includes('\0') || !text.isWellFormed() || Buffer.byteLength(text) > MAX_SOURCE_BYTES) {
    throw new BadRequestError('Expected valid UTF-8 text up to 5 MiB without NUL')
  }
}

export function sourceText(bytes: Buffer): string {
  if (bytes.length > MAX_SOURCE_BYTES) throw new BadRequestError('Source exceeds 5 MiB')
  const text = bytes.toString('utf8')
  validateText(text)
  if (!Buffer.from(text).equals(bytes)) throw new BadRequestError('Source is not UTF-8')
  return text
}

export function exactEdit(text: string, sha256: string, oldText: string, newText: string) {
  if (digest(text) !== sha256) throw new ConflictError('File changed. Read it again before editing')
  validateText(oldText)
  validateText(newText)
  if (oldText === newText) throw new BadRequestError('No change requested')
  const at = text.indexOf(oldText)
  // Starting at +1 also catches overlapping matches (e.g. aa in aaa).
  if (at < 0 || (oldText ? text.indexOf(oldText, at + 1) !== -1 : text !== '')) {
    throw new ConflictError('old_text must occur exactly once. Copy a unique excerpt from read_file')
  }
  const end = at + oldText.length
  const next = text.slice(0, at) + newText + text.slice(end)
  validateText(next)
  return { at, end, sha256: digest(next) }
}

/** Character offsets are JavaScript/UTF-16 offsets. Keep astral characters intact across chunks. */
export function excerpt(text: string, offset: number, length: number) {
  if (offset > text.length || /[\udc00-\udfff]/.test(text.charAt(offset))) throw new BadRequestError('Invalid text offset')
  let end = Math.min(offset + length, text.length)
  if (/[\udc00-\udfff]/.test(text.charAt(end))) end--
  return { sha256: digest(text), text: text.slice(offset, end), offset, next_offset: end < text.length ? end : null }
}
