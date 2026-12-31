import { useRef, useState } from 'react'
import { Columns2, Monitor, RefreshCw, Send, Trash2, X } from 'lucide-react'
import { ApiError, request } from '../lib/api.ts'
import {
  canCancel, compareIds, desktopError, eligible, looksSensitive, providerName, readPresets,
  taskGroups, texPaths, toolName, type DesktopDevice, type DesktopTask, type DesktopTool,
} from '../lib/desktop-tasks.ts'
import { getLocale } from '../lib/i18n.ts'
import { DevicePanel, desktopPost, deviceStatus, displayDevice, displayTime, useDesktopFeed, useDevices } from './DesktopDevices.tsx'
import { Button } from './ui/button.tsx'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.tsx'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs.tsx'
import { Textarea } from './ui/textarea.tsx'

type Props = {
  projectId: string
  userId: string
  paths: string[]
  initialPath: string
  initialTab?: 'history' | 'new' | 'devices'
  blocked?: string
  onClose: () => void
  onCompare: (ids: string[], path: string) => void
}

const selectClass = 'h-11 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-base focus-visible:outline-2 focus-visible:outline-ring'
const checkbox = 'size-4 shrink-0 accent-primary'
const active = 'text-emerald-800 dark:text-emerald-300'
const notice = 'rounded-lg bg-muted p-3 text-sm leading-relaxed'
const primary = 'h-11 bg-emerald-800 px-5 text-white hover:bg-emerald-900 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 dark:bg-emerald-300 dark:text-emerald-950 dark:hover:bg-emerald-200 dark:disabled:bg-muted dark:disabled:text-muted-foreground'

function Presets({ userId, value, choose }: { userId: string; value: string; choose: (value: string) => void }) {
  const zh = getLocale() === 'zh-TW'
  const key = 'workspace:desktop-presets:' + userId
  const [saved, setSaved] = useState(() => {
    try { return readPresets(localStorage.getItem(key)) } catch { return null }
  })
  const [error, setError] = useState(false)
  const [confirm, setConfirm] = useState('')
  const builtIn = zh ? [
    ['潤飾文字', '潤飾本文語句，維持原文語言與含義，保留數值、公式、標籤和引用。'],
    ['精簡摘要', '精簡摘要，保留研究目的、方法及原有結果，不新增數據。'],
    ['校對用詞', '統一術語、修正錯字與標點，保留 LaTeX 指令、數學式與引用鍵。'],
  ] : [
    ['Polish prose', 'Polish the prose in its original language. Preserve meaning, numbers, math, labels and citations.'],
    ['Shorten abstract', 'Shorten the abstract. Keep its aims, methods and findings. Do not invent data.'],
    ['Proofread', 'Standardize terminology and fix typos and punctuation. Keep LaTeX commands, math and citation keys intact.'],
  ]
  const text = value.trim()
  const canSave = !!saved && !!userId && !!text && text.length <= 3000 && !looksSensitive(text) && !saved.includes(text)

  function update(add: boolean, item: string) {
    if (!saved || !userId || (add && !canSave)) return
    try {
      const current = readPresets(localStorage.getItem(key))
      const next = add ? [...new Set([...current, item])] : current.filter(s => s !== item)
      if (next.length) localStorage.setItem(key, JSON.stringify(next))
      else localStorage.removeItem(key)
      setSaved(next)
      setConfirm('')
      setError(false)
    } catch {
      setError(true)
    }
  }

  return <details className="min-w-0">
    <summary className="cursor-pointer py-3 font-medium">{zh ? '常用指令' : 'Saved prompts'}</summary>
    <div className="space-y-2 rounded-lg bg-muted/50 p-3">
      <p className="text-sm text-muted-foreground">{zh ? '點選指令會取代目前輸入的文字。' : 'Choosing a prompt replaces your current text.'}</p>
      <div className="flex flex-wrap gap-2">
        {builtIn.map(([label, prompt]) => <Button key={label} type="button" variant="outline" className="h-11"
          onClick={() => choose(prompt)}>{label}</Button>)}
      </div>
      {saved?.map((prompt, i) => <div key={prompt} className="flex min-w-0 items-center gap-2 border-t pt-2">
        <button type="button" className="min-h-11 min-w-0 flex-1 cursor-pointer text-left whitespace-pre-wrap hover:underline"
          onClick={() => choose(prompt)}>{prompt}</button>
        <Button type="button" variant="ghost" size="icon" className="size-11" aria-label={(zh ? '刪除常用指令 ' : 'Delete saved prompt ') + (i + 1)}
          onClick={() => update(false, prompt)}><Trash2 aria-hidden="true" /></Button>
      </div>)}
      {saved && userId && <div className="space-y-2 border-t pt-2">
        <p className="text-sm text-muted-foreground">{zh ? '儲存在這個瀏覽器，請勿存入私密內容。' : 'Saved in this browser. Do not save sensitive text.'}</p>
        {confirm === text && canSave ? <div className="flex flex-wrap items-center gap-2">
          <Button type="button" className="h-11" variant="outline" onClick={() => update(true, text)}>
            {zh ? '確認不含機密並儲存' : 'Save non-sensitive text'}
          </Button>
          <Button type="button" className="h-11" variant="ghost" onClick={() => setConfirm('')}>{zh ? '取消' : 'Cancel'}</Button>
        </div> : <Button type="button" variant="outline" className="h-11" disabled={!canSave} onClick={() => setConfirm(text)}>
          {saved.includes(text) ? (zh ? '已儲存' : 'Saved') : (zh ? '儲存目前指令' : 'Save current prompt')}
        </Button>}
      </div>}
      {(!saved || error) && <p role="alert">{zh ? '無法存取常用指令。請檢查瀏覽器儲存權限。' : 'Check browser storage permissions to use saved prompts.'}</p>}
    </div>
  </details>
}

function statusLabel(status: DesktopTask['status'], zh: boolean) {
  const labels = {
    queued: ['排隊中', 'Queued'], running: ['執行中', 'Running'], finishing: ['建立新版本中', 'Finalizing'],
    completed: ['已完成', 'Completed'], failed: ['失敗', 'Failed'], cancelled: ['已取消', 'Cancelled'],
    expired: ['已逾時', 'Expired'], unknown: ['結果未確認', 'Unknown'],
  }
  return labels[status][zh ? 0 : 1]
}

function History({ tasks, devices, projectId, onCompare, refresh }: Pick<Props, 'projectId' | 'onCompare'> & {
  tasks: DesktopTask[]
  devices: DesktopDevice[]
  refresh: () => void
}) {
  const zh = getLocale() === 'zh-TW'
  const [cancelling, setCancelling] = useState('')
  const [error, setError] = useState<{ id: string; text: string }>()
  const [limit, setLimit] = useState(8)
  const groups = taskGroups(tasks)

  async function cancel(id: string) {
    if (cancelling) return
    setCancelling(id)
    setError(undefined)
    try {
      await request('/api/desktop/tasks/' + encodeURIComponent(id) + '/cancel', desktopPost())
    } catch (err) {
      setError({ id, text: desktopError(err instanceof ApiError ? err.message : undefined, zh) })
    } finally {
      setCancelling('')
      refresh()
    }
  }

  return <>
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground">{zh ? '每台電腦的任務會自動更新。' : 'Tasks refresh automatically.'}</span>
      <Button type="button" className="size-11" variant="ghost" size="icon" aria-label={zh ? '重新整理任務' : 'Refresh tasks'}
        onClick={refresh}><RefreshCw aria-hidden="true" /></Button>
    </div>
    {!groups.length && <p className={notice}>{zh ? '這份草稿還沒有電腦任務。' : 'No desktop tasks for this draft yet.'}</p>}
    <div className="divide-y">
      {groups.slice(0, limit).map(group => {
        const first = group[0]
        const ids = compareIds(group, projectId)
        const device = devices.find(d => d.id === first.deviceId)
        return <article key={first.id} className="space-y-2 py-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h3 className="min-w-0 font-medium">{first.path}</h3>
            <time dateTime={first.createdAt} className="text-xs text-muted-foreground tabular-nums">{displayTime(first.createdAt)}</time>
          </div>
          <p className="text-sm text-muted-foreground">{device ? displayDevice(device, devices) : (zh ? '電腦已不在清單中' : 'Computer no longer listed')}</p>
          <details>
            <summary className="cursor-pointer py-3 text-muted-foreground">{zh ? '查看指令' : 'View instructions'}</summary>
            <p className="whitespace-pre-wrap select-text">{first.instruction}</p>
          </details>
          {group.map(task => {
            const single = compareIds([task], projectId)
            return <div key={task.id} className="space-y-1 rounded-lg bg-muted/50 px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-h-11 flex-wrap items-center gap-x-3">
                  <span className="font-medium">{toolName[task.tool]}</span>
                  <span role="status" className={task.status === 'completed' ? active :
                    task.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}>
                    {statusLabel(task.status, zh)}
                  </span>
                </div>
                {canCancel(task.status) && <Button type="button" variant="outline" className="h-11" disabled={!!cancelling}
                  onClick={() => cancel(task.id)}>
                  {cancelling === task.id ? (zh ? '取消中…' : 'Cancelling…') : (zh ? '取消任務' : 'Cancel task')}
                </Button>}
                {!!single.length && <Button type="button" className="h-11" variant="outline"
                  onClick={() => onCompare(single, task.path)}>{zh ? '比較版本' : 'Compare versions'}</Button>}
              </div>
              {task.label && <p>{task.label}</p>}
              {task.summary && <p className="whitespace-pre-wrap select-text">{task.summary}</p>}
              {task.build && <p className={task.build === 'success' ? 'text-muted-foreground' : 'text-destructive'}>
                {task.build === 'success' ? (zh ? '編譯成功' : 'Build succeeded') : (zh ? '編譯失敗，採用前請核對原始碼。' : 'Build failed. Review the source before adopting.')}
              </p>}
              {task.status === 'completed' && !single.length && <p>{zh ? '找不到可比較的新版本。' : 'No new version is available to compare.'}</p>}
              {(task.status === 'unknown' || task.status === 'failed') && <p>{desktopError(task.status === 'unknown' ? 'unknown' : task.error || 'failed', zh)}</p>}
              {error?.id === task.id && <p role="alert">{error.text}</p>}
            </div>
          })}
          {ids.length === 2 && <Button type="button" className={primary + ' w-full'} onClick={() => onCompare(ids, first.path)}>
            <Columns2 aria-hidden="true" />{zh ? '一起比較' : 'Compare both'}
          </Button>}
        </article>
      })}
    </div>
    {groups.length > limit && <Button type="button" variant="outline" className="h-11 w-full" onClick={() => setLimit(n => n + 8)}>
      {zh ? '顯示更多任務' : 'Show more tasks'}
    </Button>}
  </>
}

export function DesktopTasks(props: Props) {
  // Never carry prompts, device choice or consent across users or source drafts.
  return <TaskDialog key={JSON.stringify([props.userId, props.projectId])} {...props} />
}

function TaskDialog({ projectId, userId, paths, initialPath, initialTab, blocked, onClose, onCompare }: Props) {
  const zh = getLocale() === 'zh-TW'
  const feed = useDevices()
  const devices = feed.data?.devices ?? []
  const url = '/api/desktop/projects/' + encodeURIComponent(projectId) + '/tasks'
  const history = useDesktopFeed<{ tasks: DesktopTask[] }>(url, 4500)
  const tasks = history.data?.tasks ?? []
  const activeCount = tasks.filter(t => canCancel(t.status) || t.status === 'finishing').length
  const files = texPaths(paths)
  const [tab, setTab] = useState<string>(initialTab ?? 'new')
  const [path, setPath] = useState(() => files.includes(initialPath) ? initialPath : files[0] ?? '')
  const [deviceId, setDeviceId] = useState('')
  const [tools, setTools] = useState<DesktopTool[]>([])
  const [instruction, setInstruction] = useState('')
  const [consent, setConsent] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState('')
  const pending = useRef(false)
  const usable = devices.filter(d => Date.parse(d.expiresAt) > Date.now())
  const device = deviceId ? usable.find(d => d.id === deviceId) : usable.find(d => d.online) ?? usable[0]
  const requestKey = JSON.stringify([device?.id, tools, path, instruction])
  const sensitive = looksSensitive(instruction)
  const missing = !!uncertain && !tasks.some(task => task.requestId === uncertain)
  const secure = window.isSecureContext && typeof crypto.randomUUID === 'function'
  const ready = secure && !blocked && !busy && !feed.failed && !missing && files.includes(path) && !sensitive &&
    !!instruction.trim() && instruction.length <= 3000 && eligible(device, tools, Date.now())
  const canSend = ready && consent === requestKey

  function changePrompt(text: string) {
    setInstruction(text)
    setConsent('')
    setError('')
  }

  async function submit() {
    if (!canSend || pending.current || !device || !eligible(device, tools, Date.now())) return
    pending.current = true
    setBusy(true)
    setConsent('')
    setError('')
    let requestId = ''
    try {
      requestId = crypto.randomUUID()
      const result = await request<{ tasks: DesktopTask[] }>(url, desktopPost({
        requestId, deviceId: device.id, tools, path, instruction: instruction.trim(),
      }))
      if (result.tasks.length !== tools.length || !tools.every(tool =>
        result.tasks.some(task => task.requestId === requestId && task.tool === tool && task.path === path && task.deviceId === device.id))) throw new Error('unknown')
      history.setData(previous => ({
        tasks: [...result.tasks, ...(previous?.tasks ?? []).filter(task => task.requestId !== requestId)],
      }))
      setInstruction('')
      setTab('history')
    } catch (err) {
      if (!requestId) {
        setError(zh ? '無法產生任務編號，請確認瀏覽器支援安全連線。' : 'Could not create a task ID. Check your secure connection.')
      } else if (err instanceof ApiError && err.status < 500 && ['invalid', 'denied', 'limit', 'stale', 'blocked', 'conflict'].includes(err.message)) {
        setError(desktopError(err.message, zh))
      } else {
        setUncertain(requestId)
        setTab('history')
      }
    } finally {
      pending.current = false
      setBusy(false)
      history.refresh()
    }
  }

  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent showCloseButton={false}
      className="flex max-h-dvh max-w-full flex-col gap-0 overflow-hidden rounded-none p-0 max-sm:h-dvh sm:max-h-[92dvh] sm:max-w-2xl sm:rounded-xl">
      <div className="flex items-start justify-between gap-2 px-4 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6">
        <div className="min-w-0">
          <DialogTitle className="text-xl font-semibold">{zh ? '交給我的電腦' : 'Desktop tasks'}</DialogTitle>
          <DialogDescription className="mt-1">{zh ? '每個工具各建一版，保留原稿。' :
            'Each tool edits a separate new version. Your original stays intact.'}</DialogDescription>
        </div>
        <Button type="button" variant="ghost" size="icon" className="size-11" aria-label={zh ? '關閉' : 'Close'} onClick={onClose}>
          <X aria-hidden="true" />
        </Button>
      </div>
      <Tabs value={tab} onValueChange={setTab} className="min-h-0 flex-1 gap-0">
        <div className="mt-2 border-b px-3 sm:px-5">
          <TabsList variant="line" className="max-w-full gap-2 p-0 group-data-horizontal/tabs:h-12">
            <TabsTrigger value="new">{zh ? '新增任務' : 'New task'}</TabsTrigger>
            <TabsTrigger value="history">{zh ? '任務紀錄' : 'History'}{activeCount > 0 &&
              <span className="tabular-nums">{activeCount}<span className="sr-only">{zh ? ' 件尚未完成' : ' pending tasks'}</span></span>}</TabsTrigger>
            <TabsTrigger value="devices">{zh ? '電腦' : 'Computers'}</TabsTrigger>
          </TabsList>
        </div>
        <div key={tab} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] [overflow-wrap:anywhere] sm:px-6">
          {missing && <p className={notice + ' mb-3'} role="alert">{desktopError('unknown', zh)}</p>}
          <TabsContent value="new">
            {!secure && <p role="alert" className={notice + ' mb-4'}>{zh ? '送出任務需要安全連線，請使用 HTTPS。' : 'Open this page over HTTPS to send tasks.'}</p>}
            {blocked && <p role="status" className={notice + ' mb-4'}>{blocked}</p>}
            {feed.failed ? <div role="alert" className={notice}>
              <p>{zh ? '無法更新電腦清單。' : 'Could not refresh computers.'}</p>
              <Button type="button" className="mt-2 h-11" variant="outline" onClick={feed.refresh}>{zh ? '重新整理' : 'Refresh'}</Button>
            </div> : !feed.data ? <p role="status">{zh ? '讀取電腦中…' : 'Loading computers…'}</p>
              : !usable.length ? <div className="space-y-3">
                <p>{zh ? '請先配對要執行 Codex 或 Claude Code 的電腦。' : 'Pair a computer to run Codex or Claude Code.'}</p>
                <Button type="button" className={primary} onClick={() => setTab('devices')}>
                  <Monitor aria-hidden="true" />{zh ? '配對電腦' : 'Pair computer'}
                </Button>
              </div> : <fieldset disabled={busy} className="min-w-0 space-y-3 sm:space-y-4">
                <div className="grid min-w-0 grid-cols-1 gap-3 min-[380px]:grid-cols-2 sm:gap-4">
                  <label className="grid min-w-0 gap-2 font-medium">
                    {zh ? '執行電腦' : 'Computer'}
                    <select className={selectClass} value={device?.id ?? ''} onChange={e => {
                      setDeviceId(e.target.value)
                      setTools([])
                      setConsent('')
                      setError('')
                    }}>
                      {!device && <option value="" disabled>{zh ? '請重新選擇' : 'Select again'}</option>}
                      {usable.map(d => <option key={d.id} value={d.id}>{displayDevice(d, devices)} · {deviceStatus(d, zh)}</option>)}
                    </select>
                  </label>
                  <label className="grid min-w-0 gap-2 font-medium">
                    {zh ? 'LaTeX 檔案' : 'LaTeX file'}
                    <select className={selectClass} disabled={!files.length} value={files.includes(path) ? path : ''}
                      onChange={e => { setPath(e.target.value); setConsent(''); setError('') }}>
                      {!files.includes(path) && <option value="" disabled>{files.length ? (zh ? '請重新選擇' : 'Select again') :
                        (zh ? '沒有 .tex 或 .ltx 檔案' : 'No .tex or .ltx files')}</option>}
                      {files.map(file => <option key={file} value={file}>{file}</option>)}
                    </select>
                  </label>
                </div>
                {device && !device.online && <p className={notice}>
                  {zh ? '電腦離線，任務可等候連線 24 小時。' : 'Computer offline. Tasks wait up to 24 hours. Start the connector.'}
                </p>}
                <fieldset className="min-w-0">
                  <legend className="mb-2 font-medium">{zh ? '工具（可複選）' : 'Tools (choose one or both)'}</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {(['codex', 'claude'] as const).map(tool => {
                      const checked = tools.includes(tool)
                      const available = device?.tools.includes(tool)
                      return <label key={tool} className={'flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 ' +
                        (!available ? 'text-muted-foreground' : checked ? 'cursor-pointer border-primary bg-primary/10' : 'cursor-pointer hover:bg-muted/50')}>
                        <input type="checkbox" className={checkbox} checked={checked} disabled={!available && !checked} onChange={() => {
                          setTools(checked ? tools.filter(t => t !== tool) : [...tools, tool])
                          setDeviceId(device?.id ?? '')
                          setConsent('')
                          setError('')
                        }} />
                        <span>{toolName[tool]}{!available && <span className="block text-xs">{zh ? '未啟用' : 'Unavailable'}</span>}</span>
                      </label>
                    })}
                  </div>
                </fieldset>
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="desktop-instruction" className="font-medium">{zh ? '修改指令' : 'Instructions'}</label>
                    <span className="text-xs text-muted-foreground tabular-nums">{instruction.length} / 3000</span>
                  </div>
                  <Textarea id="desktop-instruction" className="mt-2 max-h-56 min-h-28 resize-y md:text-base" value={instruction} autoComplete="off"
                    spellCheck={false} maxLength={3000} onChange={e => changePrompt(e.target.value)} aria-invalid={sensitive}
                    placeholder={zh ? '例如，精簡第一節的文字，保留公式和引用。' : 'Shorten the introduction. Keep equations and citations.'} />
                  {sensitive && <p role="alert" className="mt-2 text-destructive">{zh ? '指令疑似含有機密，請移除後再試。' : 'Remove possible secrets from the instructions.'}</p>}
                  <Presets userId={userId} value={instruction} choose={changePrompt} />
                </div>
                <div className="space-y-3 border-t pt-3">
                  <label className="flex min-h-11 cursor-pointer items-start gap-3 leading-relaxed">
                    <input type="checkbox" className={checkbox + ' mt-1'} disabled={!ready} checked={ready && consent === requestKey}
                      onChange={e => setConsent(e.target.checked ? requestKey : '')} />
                    <span>{zh ? '我同意透過所選電腦，將單一檔案 ' : 'I agree to send only '}
                      <strong className="font-medium">{files.includes(path) ? path : (zh ? '所選檔案' : 'the selected file')}</strong>
                      {zh ? ' 的完整內容（含註解）與指令交給 ' : ' in full (including comments) and these instructions via my computer to '}
                      {tools.map(tool => providerName[tool]).join(zh ? ' 與 ' : ' and ') || (zh ? '所選工具的供應商' : 'the selected providers')}
                      {zh ? '。' : '.'}
                    </span>
                  </label>
                  <p className="text-sm text-muted-foreground">{zh ? '請先關閉自動加值或額外用量，網站無法代查。' :
                    'Uses your personal plan. Turn off auto-reload or extra usage first. This site cannot check those settings.'}</p>
                  {error && <p role="alert" className="text-destructive">{error}</p>}
                </div>
              </fieldset>}
          </TabsContent>
          <TabsContent value="history">
            {history.failed && <p role="alert" className={notice}>{zh ? '無法更新任務，顯示的紀錄可能已過期。' :
              'Could not refresh tasks. Records may be stale.'}</p>}
            {history.data ? <History tasks={tasks} devices={devices} onCompare={onCompare} projectId={projectId} refresh={history.refresh} />
              : history.failed ? <Button type="button" className="mt-2 h-11" variant="outline" onClick={history.refresh}>
                {zh ? '重新整理任務' : 'Refresh tasks'}
              </Button> : <p role="status">{zh ? '讀取任務中…' : 'Loading tasks…'}</p>}
          </TabsContent>
          <TabsContent value="devices"><DevicePanel feed={feed} /></TabsContent>
        </div>
      </Tabs>
      {tab === 'new' && usable.length > 0 && !feed.failed &&
        <div className="flex shrink-0 items-center justify-between gap-2 border-t px-4 pt-3 pb-[max(.75rem,env(safe-area-inset-bottom))] sm:px-6">
          <span className="text-sm text-muted-foreground">{tools.length
            ? zh ? '預計新增 ' + tools.length + ' 個版本' : tools.length === 2 ? 'Two new drafts' : 'One new draft'
            : zh ? '請選擇工具' : 'Select a tool'}</span>
          <Button type="button" className={primary} disabled={!canSend} onClick={submit}>
            <Send aria-hidden="true" />{busy ? (zh ? '送出中…' : 'Sending…') : (zh ? '送出任務' : 'Send task')}
          </Button>
        </div>}
    </DialogContent>
  </Dialog>
}
