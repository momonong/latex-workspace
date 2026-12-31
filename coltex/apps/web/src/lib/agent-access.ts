// LaTeX Workspace · Consent is bound to the exact local callback displayed to the user.
export const modes = ['read', 'suggest', 'fork', 'edit'] as const
export type AgentMode = typeof modes[number]
export const durations = [1, 7, 30] as const
export type Duration = typeof durations[number]
export type Draft = { id: string; name: string; label: string; role: 'owner' | 'editor' }

export function modeLabels(zh: boolean): Record<AgentMode, string> {
  return zh
    ? { read: '唯讀', suggest: '提出建議', fork: '只改新副本', edit: '直接編輯原稿' }
    : { read: 'Read only', suggest: 'Suggest changes', fork: 'Edit new copies only', edit: 'Edit originals' }
}

export function validGrant(drafts: Draft[], ids: string[], mode: AgentMode | undefined,
  days: Duration | undefined, templates: boolean): boolean {
  if (!mode || !days || !modes.includes(mode) || !durations.includes(days)) return false
  if (templates && mode !== 'fork' && mode !== 'edit') return false
  if ((!ids.length && !templates) || ids.length > 50 || new Set(ids).size !== ids.length) return false
  const eligible = new Set(drafts.filter(d => d.role === 'owner' || (d.role === 'editor' && mode !== 'fork')).map(d => d.id))
  return ids.every(id => eligible.has(id))
}

export function validCallback(uri: string): boolean {
  const match = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{3,4})\/(?:oauth\/callback|callback(?:\/[\w-]{1,128})?)$/.exec(uri)
  return !!match && Number(match[1]) > 1023 && Number(match[1]) <= 65535
}

export function validReturn(uri: string, expected: string, allow: boolean, issuer: string): boolean {
  if (!validCallback(expected) || typeof uri !== 'string' || !uri.startsWith(expected + '?') || uri.includes('#')) return false
  const { searchParams } = new URL(uri)
  return searchParams.size === 3 && searchParams.get('iss') === issuer &&
    !!searchParams.get('state') && !!searchParams.get(allow ? 'code' : 'error')
}
