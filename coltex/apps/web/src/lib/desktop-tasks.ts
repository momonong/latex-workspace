export type DesktopTool = 'codex' | 'claude'
export const toolName = { codex: 'Codex', claude: 'Claude Code' }
export const providerName = { codex: 'OpenAI', claude: 'Anthropic' }

export type DesktopDevice = {
  id: string
  name: string
  tools: DesktopTool[]
  online: boolean
  expiresAt: string
}

export type DesktopTask = {
  id: string
  requestId: string
  deviceId: string
  tool: DesktopTool
  status: 'queued' | 'running' | 'finishing' | 'completed' | 'failed' | 'cancelled' | 'expired' | 'unknown'
  path: string
  instruction: string
  createdAt: string
  draftId?: string | null
  label?: string | null
  summary?: string | null
  build?: 'success' | 'failed' | null
  error?: string | null
}

export function texPaths(paths: string[]) {
  return paths.filter(path => /\.(tex|ltx)$/i.test(path) && !path.includes('\\') &&
    !path.split('/').some(part => !part || part.startsWith('.')))
}

// Guard against accidentally pasting credentials. Free text still needs user review before saving.
export function looksSensitive(text: string) {
  return /(?:密碼|私鑰|金鑰|權杖|配對碼|password|passwd|secret|api[ _-]?key|access[ _-]?token|bearer\s|private key|sk-[a-z0-9_-]{8,}|[a-z0-9_-]{32,}|https?:\/\/\S+@)/i.test(text)
}

export function readPresets(raw: string | null): string[] {
  const data: unknown = JSON.parse(raw ?? '[]')
  if (!Array.isArray(data)) throw new Error('invalid')
  return [...new Set(data.filter((s): s is string =>
    typeof s === 'string' && !!s.trim() && s.length <= 3000 && !looksSensitive(s)))]
}

export function eligible(device: DesktopDevice | undefined, tools: DesktopTool[], now: number) {
  return !!device && Date.parse(device.expiresAt) > now && tools.length > 0 && tools.length <= 2 &&
    new Set(tools).size === tools.length && tools.every(tool => device.tools.includes(tool))
}

export function taskGroups(tasks: DesktopTask[]) {
  const groups = new Map<string, DesktopTask[]>()
  for (const task of [...tasks].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))) {
    const key = task.requestId || task.id
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(task)
  }
  return [...groups.values()]
}

export function canCancel(status: DesktopTask['status']) {
  return status === 'queued' || status === 'running'
}

export function compareIds(group: DesktopTask[], source: string): string[] {
  const first = group[0]
  const drafts = group.flatMap(task =>
    task.status === 'completed' && task.draftId && task.draftId !== source &&
    task.requestId === first.requestId && task.path === first.path && task.deviceId === first.deviceId
      ? [task.draftId] : [])
  if (drafts.length !== group.length || drafts.length > 2 ||
      new Set(group.map(t => t.tool)).size !== group.length || new Set(drafts).size !== group.length) return []
  return drafts
}

export function desktopError(code: unknown, zh: boolean) {
  switch (code) {
    case 'invalid': return zh ? '資料不符，請檢查檔案與指令。' : 'Check the file and instructions.'
    case 'denied': return zh ? '權限不足，請核對專案與裝置授權。' : 'Check project and computer permissions.'
    case 'stale': return zh ? '狀態已變更，請重新整理。' : 'The state has changed. Refresh to check.'
    case 'conflict': return zh ? '紀錄有衝突，請先核對最新狀態。' : 'Conflicting records. Check the latest status.'
    case 'limit': return zh ? '已達上限，請檢查待辦數量與今日用量。' : 'Limit reached. Check pending tasks and daily usage.'
    case 'blocked': return zh ? '工具未通過執行條件，請核對登入與額外計費設定。' : 'Execution blocked. Check sign-in and extra usage settings.'
    case 'failed': return zh ? '未能完成，請檢查電腦上的連接程式。' : 'Could not finish. Check the desktop connector.'
    default: return zh ? '結果未確認，請先核對紀錄，勿重送。' : 'Outcome unknown. Check records before sending again.'
  }
}
