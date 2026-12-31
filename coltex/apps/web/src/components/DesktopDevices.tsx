import { useEffect, useState } from 'react'
import { Check, Copy, Download, Monitor, RefreshCw } from 'lucide-react'
import { ApiError, request } from '../lib/api.ts'
import { copyText } from '../lib/clipboard.ts'
import { desktopError, toolName, type DesktopDevice } from '../lib/desktop-tasks.ts'
import { getLocale, intlLocale } from '../lib/i18n.ts'
import { Button } from './ui/button.tsx'

export function desktopPost(body: unknown = {}): RequestInit {
  return {
    method: 'POST', redirect: 'error', cache: 'no-store', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(30_000),
  }
}

// Poll reads only. Changing the URL or manually refreshing invalidates the previous in-flight read.
export function useDesktopFeed<T>(url: string, interval: number) {
  const [data, setData] = useState<T>()
  const [failed, setFailed] = useState(false)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let live = true
    let timer: number
    const controller = new AbortController()
    async function load() {
      try {
        const result = await request<T>(url, {
          cache: 'no-store', redirect: 'error', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        })
        if (!live) return
        setData(result)
        setFailed(false)
      } catch {
        if (live) setFailed(true)
      } finally {
        if (live) timer = window.setTimeout(load, interval)
      }
    }
    void load()
    return () => {
      live = false
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [url, version, interval])
  return { data, failed, setData, refresh: () => setVersion(v => v + 1) }
}

export function useDevices() {
  return useDesktopFeed<{ devices: DesktopDevice[] }>('/api/desktop/devices', 6000)
}

export function displayTime(iso: string) {
  const date = new Date(iso)
  return Number.isFinite(date.valueOf()) ? date.toLocaleString(intlLocale(), { dateStyle: 'short', timeStyle: 'short' }) : '—'
}

export function displayDevice(device: DesktopDevice, devices: DesktopDevice[]) {
  return devices.some(d => d.id !== device.id && d.name === device.name)
    ? device.name + ' · ' + device.id.slice(-6) : device.name
}

export function deviceStatus(device: DesktopDevice, zh: boolean) {
  if (!(Date.parse(device.expiresAt) > Date.now())) return zh ? '已到期' : 'Expired'
  return device.online ? (zh ? '在線' : 'Online') : (zh ? '離線' : 'Offline')
}

export function DesktopDevices() {
  const feed = useDevices()
  return <DevicePanel feed={feed} />
}

function Command({ value }: { value: string }) {
  const zh = getLocale() === 'zh-TW'
  const [copied, setCopied] = useState('')
  const ok = copied === value
  return <div className="mt-2 flex items-center gap-2 rounded-lg bg-muted py-1 pr-1 pl-3">
    <code className="min-w-0 flex-1 py-1.5 select-all">{value}</code>
    <Button type="button" variant="ghost" className="size-11" size="icon" aria-label={ok
      ? zh ? '已複製' : 'Copied' : zh ? '複製指令' : 'Copy command'} onClick={async () => {
      setCopied(await copyText(value) ? value : 'failed')
    }}>
      {ok ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </Button>
    {copied === 'failed' && <span role="status">{zh ? '請手動複製' : 'Copy manually'}</span>}
  </div>
}

type Pair = { code: string; expiresAt: string; knownIds: string[] }

export function DevicePanel({ feed }: { feed: ReturnType<typeof useDevices> }) {
  const zh = getLocale() === 'zh-TW'
  const devices = feed.data?.devices
  const [pair, setPair] = useState<Pair>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [revoke, setRevoke] = useState('')
  const [pairTools, setPairTools] = useState('codex')
  const [showSetup, setShowSetup] = useState<boolean>()
  const [notice, setNotice] = useState('')
  const command = 'node workspace-connector.mjs pair --site ' + window.location.origin + (pairTools === 'codex' ? '' : ' --tools ' + pairTools)

  useEffect(() => {
    if (!pair) return
    if (devices?.some(d => !pair.knownIds.includes(d.id))) {
      setPair(undefined)
      setNotice(zh ? '偵測到新電腦，請核對名稱與工具。' : 'New computer detected. Verify its name and tools.')
      return
    }
    const timer = window.setTimeout(() => {
      setPair(undefined)
      setNotice(zh ? '配對碼已到期。' : 'Pairing code expired.')
    }, Date.parse(pair.expiresAt) - Date.now())
    return () => window.clearTimeout(timer)
  }, [devices, pair, zh])

  async function issue() {
    if (!devices || busy || !window.isSecureContext) return
    setBusy(true)
    setPair(undefined)
    setShowSetup(true)
    setNotice('')
    setMessage('')
    try {
      const result = await request<{ code: string; expiresAt: string }>('/api/desktop/pair', desktopPost())
      setPair({ ...result, knownIds: devices.map(d => d.id) })
    } catch (error) {
      setMessage(desktopError(error instanceof ApiError ? error.message : undefined, zh))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!revoke || busy) return
    setBusy(true)
    setMessage('')
    try {
      await request('/api/desktop/devices/' + encodeURIComponent(revoke) + '/revoke', desktopPost())
      setNotice(zh ? '已撤銷電腦授權。' : 'Computer access revoked.')
    } catch (error) {
      setMessage(desktopError(error instanceof ApiError ? error.message : undefined, zh))
    } finally {
      setRevoke('')
      setBusy(false)
      feed.refresh()
    }
  }

  return <section className="min-w-0 space-y-3 text-sm [overflow-wrap:anywhere]">
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-base font-semibold">{zh ? '我的電腦' : 'My computers'}</h3>
      <Button type="button" variant="ghost" size="icon" className="size-11" onClick={feed.refresh}
        aria-label={zh ? '重新整理電腦' : 'Refresh computers'}><RefreshCw aria-hidden="true" /></Button>
    </div>
    {feed.failed ? <p role="alert">{zh ? '無法更新電腦清單，請重新整理。' : 'Computer list may be stale. Refresh to check.'}</p>
      : !devices ? <p role="status">{zh ? '讀取中…' : 'Loading…'}</p>
      : !devices.length && <p className="text-muted-foreground">{zh ? '還沒有配對電腦。請在要執行任務的電腦完成以下步驟。' :
        'No paired computers yet. Follow these steps on the computer that will run tasks.'}</p>}
    <ul className="divide-y">
      {devices?.map(d => <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Monitor className="size-4 shrink-0" aria-hidden="true" />
            <span className="font-medium">{displayDevice(d, devices!)}</span>
            <span className="rounded bg-muted px-2 py-0.5 text-xs">{deviceStatus(d, zh)}</span>
          </div>
          <p className="text-muted-foreground">{d.tools.map(tool => toolName[tool]).join(' · ')}</p>
          <p className="text-xs text-muted-foreground tabular-nums">{zh ? '授權到期 ' : 'Expires '}{displayTime(d.expiresAt)}</p>
        </div>
        {revoke === d.id ? <div className="flex w-full flex-wrap items-center gap-2">
          <p className="w-full">{zh ? '撤銷後，這台電腦將無法再領取任務。' : 'Revoking access prevents this computer from picking up tasks.'}</p>
          <Button type="button" className="h-11" variant="destructive" disabled={busy} onClick={remove}>
            {zh ? '確認撤銷' : 'Confirm revocation'}
          </Button>
          <Button type="button" className="h-11" variant="ghost" disabled={busy} onClick={() => setRevoke('')}>{zh ? '取消' : 'Cancel'}</Button>
        </div> : <Button type="button" className="h-11 text-destructive" variant="ghost" disabled={busy}
          aria-label={(zh ? '撤銷 ' : 'Revoke ') + displayDevice(d, devices!)} onClick={() => setRevoke(d.id)}>{zh ? '撤銷' : 'Revoke'}</Button>}
      </li>)}
    </ul>
    {message && <p role="alert" className="text-destructive">{message}</p>}
    {notice && <p role="status">{notice}</p>}
    <details open={showSetup ?? devices?.length === 0} className="min-w-0 border-t"
      onToggle={event => setShowSetup(event.currentTarget.open)}>
      <summary className="cursor-pointer py-3 font-medium">{zh ? '配對新電腦' : 'Pair a computer'}</summary>
      <ol className="list-decimal space-y-4 pl-5 marker:text-muted-foreground">
        <li>
          <p>{zh ? '在 macOS、Linux 或 WSL 安裝 Node.js 22 以上版本，登入 Codex 或 Claude Code 的個人訂閱。' :
            'On macOS, Linux or WSL, install Node.js 22+ and sign in to Codex or Claude Code with your personal subscription.'}</p>
          <Button asChild variant="outline" className="mt-2 h-11">
            <a href="/workspace-connector.mjs" download><Download aria-hidden="true" />{zh ? '下載連接程式' : 'Download connector'}</a>
          </Button>
        </li>
        <li>
          <p>{zh ? '在下載資料夾執行配對指令。預設使用 Codex。' : 'Run this in the download folder. Codex is the default.'}</p>
          <select className="my-2 h-11 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-base"
            aria-label={zh ? '要配對的工具' : 'Tools to pair'} value={pairTools} onChange={e => setPairTools(e.target.value)}>
            <option value="codex">{'Codex'}</option>
            <option value="claude">{'Claude Code'}</option>
            <option value="codex,claude">{'Codex + Claude Code'}</option>
          </select>
          <Command value={command} />
        </li>
        <li>
          <p>{zh ? '只在連接程式詢問時貼入配對碼。五分鐘內限用一次，產生新碼會使舊碼失效。' :
            'Paste the code only at the connector prompt. Valid once for five minutes. A new code invalidates the previous one.'}</p>
          {pair && <div className="mt-2 space-y-1 rounded-md bg-muted p-3">
            <code className="block break-all select-all">{pair.code}</code>
            <span className="text-xs text-muted-foreground">{zh ? '到期 ' : 'Expires '}{displayTime(pair.expiresAt)}</span>
          </div>}
          {!window.isSecureContext && <p role="alert">{zh ? '請透過 HTTPS 取得配對碼。' : 'Use HTTPS to request a code.'}</p>}
          <Button type="button" className="mt-2 h-11 bg-emerald-800 text-white hover:bg-emerald-900 dark:bg-emerald-300 dark:text-emerald-950 dark:hover:bg-emerald-200" disabled={busy || !devices || feed.failed || !window.isSecureContext} onClick={issue}>
            {busy && !revoke ? (zh ? '產生中…' : 'Generating…') : pair ? (zh ? '重新產生配對碼' : 'Replace pairing code') : (zh ? '產生配對碼' : 'Generate pairing code')}
          </Button>
        </li>
        <li>
          <p>{zh ? '先確認所選工具已關閉 ChatGPT 自動加值或 Claude 額外用量。確認後再執行並保持開啟。' : 'Check that ChatGPT auto-reload or Claude extra usage is off for each selected tool. Only then run this and leave it open.'}</p>
          <Command value="node workspace-connector.mjs run --no-extra-confirmed" />
        </li>
      </ol>
      <p className="mt-4 text-muted-foreground">{zh ? '重新配對前，請先撤銷舊授權，停止連接程式，再清除本機配對。' :
        'To pair again, revoke the old device, stop the connector, then clear its local pairing.'}</p>
      <code className="select-all">{'node workspace-connector.mjs forget'}</code>
    </details>
  </section>
}
