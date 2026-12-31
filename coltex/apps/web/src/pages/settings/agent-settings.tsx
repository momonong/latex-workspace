// LaTeX Workspace · Personal MCP setup and access management.
import { useEffect, useState } from 'react'
import { Copy, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { DesktopDevices } from '@/components/DesktopDevices'
import { confirmDialog } from '@/components/confirm'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { modeLabels, type AgentMode } from '@/lib/agent-access'
import { request } from '@/lib/api'
import { copyText } from '@/lib/clipboard'
import { getLocale, intlLocale } from '@/lib/i18n'
import { AgentSuggestions } from './agent-suggestions'

type Connection = {
  id: string
  clientName: string
  mode: AgentMode
  templates: boolean
  expiresAt: string
  pending: boolean
  lastUsedAt: string | null
  projects: { id: string; name: string; label: string; editable: boolean }[]
}

function Command({ label, command }: { label: string; command: string }) {
  const zh = getLocale() === 'zh-TW'
  async function copy() {
    if (await copyText(command).catch(() => false)) toast.success(zh ? '已複製指令' : 'Command copied')
    else toast.error(zh ? '請選取指令後手動複製。' : 'Select the command and copy it manually.')
  }
  return (
    <div className="grid min-w-0 gap-2">
      <p>{label}</p>
      <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-card p-1 pl-3">
        <code dir="ltr" className="min-w-0 flex-1 text-xs select-all [overflow-wrap:anywhere]">{command.split(' ').map((part, i) =>
          <span key={i}>{i > 0 && ' '}<span className={part.startsWith('--') ? 'whitespace-nowrap' : ''}>{part}</span></span>)}</code>
        <Button variant="ghost" onClick={copy} className="max-sm:size-11" aria-label={(zh ? '複製指令，' : 'Copy command, ') + label}>
          <Copy /><span className="max-sm:sr-only">{zh ? '複製' : 'Copy'}</span>
        </Button>
      </div>
    </div>
  )
}

function Setup() {
  const zh = getLocale() === 'zh-TW'
  const endpoint = window.location.origin + '/api/mcp'
  const first = zh ? '在電腦的終端機加入 LaTeX Workspace。' : 'Add LaTeX Workspace in your terminal.'
  return (
    <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-8">
      <div className="space-y-2">
        <h1 className="text-lg font-semibold">{zh ? '設定 MCP 連線' : 'Set up an MCP connection'}</h1>
        <p>{zh ? '用自己的 AI 訂閱操作草稿。先登入你的工具，再依序執行指令。' :
          'Use your AI subscription to work on drafts. Sign in to your tool first, then run the commands in order.'}</p>
        <p className="text-muted-foreground">{zh ? '不用在這裡提供 API 金鑰或密碼。用量與費用依你在工具內登入的方案計算。' :
          'No API key or password needed here. Usage and billing depend on how you sign in to your tool.'}</p>
      </div>
      <Tabs defaultValue="codex" className="min-w-0 gap-4 rounded-xl bg-muted/60 p-4">
        <TabsList className="min-h-10 max-sm:min-h-12 max-sm:w-full" aria-label={zh ? '選擇工具' : 'Choose a tool'}>
          <TabsTrigger className="px-4 max-sm:min-h-11" value="codex">{'Codex'}</TabsTrigger>
          <TabsTrigger className="px-4 max-sm:min-h-11" value="claude">{'Claude Code'}</TabsTrigger>
        </TabsList>
        <TabsContent value="codex" className="space-y-4">
          <Command label={first} command={'codex mcp add latex-workspace --url ' + endpoint} />
          <Command label={zh ? '如果沒有自動開啟授權頁，再執行這一行。' : 'If authorization did not open automatically, run this command.'}
            command="codex mcp login latex-workspace" />
        </TabsContent>
        <TabsContent value="claude" className="space-y-4">
          <Command label={first} command={'claude mcp add --transport http --scope user latex-workspace ' + endpoint} />
          <Command label={zh ? '在 Claude Code 內輸入下方指令，選取 latex-workspace 並開始驗證。' :
            'Run this in Claude Code, choose latex-workspace and authenticate.'} command="/mcp" />
        </TabsContent>
        <p className="text-muted-foreground">{zh ?
          '在瀏覽器核對請求，選擇草稿、權限與期限。授權後，回到工具試著問「我能讀取哪些草稿？」' :
          'Review the request in your browser and choose drafts, access and duration. Then ask your tool “Which drafts can I read?”'}</p>
        <details className="border-t pt-1">
          <summary className="cursor-pointer py-2 font-medium">{zh ? '怎麼套用會議範本？' : 'How do I use a conference template?'}</summary>
          <p className="text-muted-foreground">{zh ?
            '自備 ZIP 可先在專案清單按「匯入」，再連線並勾選自己的原稿和範本專案。若使用內建格式，勾選原稿即可。選「只改新副本」並允許使用範本，再從「AI 寫作」選「套用會議範本」，開啟工具或複製任務。' :
            'Import your ZIP on the dashboard first. Authorize your original and template drafts together, or just the original for a built-in format. Choose Edit new copies only, enable templates and choose Apply a conference template in AI writing. Open your app or copy the task.'}</p>
        </details>
      </Tabs>
    </section>
  )
}

function date(value: string) {
  return new Date(value).toLocaleString(intlLocale(), { dateStyle: 'medium', timeStyle: 'short' })
}

function Connections() {
  const zh = getLocale() === 'zh-TW'
  const labels = modeLabels(zh)
  const [connections, setConnections] = useState<Connection[]>()
  const [refresh, setRefresh] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [revoking, setRevoking] = useState(false)
  const url = '/api/agent/connections'

  useEffect(() => {
    if (revoking) return
    let live = true
    setLoading(true)
    setFailed(false)
    request<{ connections: Connection[] }>(url, { cache: 'no-store', redirect: 'error' }).then(result => {
      if (live) setConnections(result.connections)
    }, () => {
      if (live) setFailed(true)
    }).finally(() => { if (live) setLoading(false) })
    const onFocus = () => setRefresh(n => n + 1)
    window.addEventListener('focus', onFocus)
    return () => {
      live = false
      window.removeEventListener('focus', onFocus)
    }
  }, [refresh, revoking])

  async function revoke(connection: Connection) {
    if (!await confirmDialog({
      title: zh ? '撤銷這條連線？' : 'Revoke this connection?',
      description: <><bdi className="[overflow-wrap:anywhere]">{connection.clientName}</bdi>{zh ?
        ' 將失去這條連線的所有權限。已傳出的資料無法收回。' :
        ' will lose all access through this connection. Data already shared cannot be recalled.'}</>,
      confirmLabel: zh ? '撤銷連線' : 'Revoke connection',
      destructive: true,
    })) return
    setRevoking(true)
    try {
      await request<void>(url + '/' + encodeURIComponent(connection.id), { method: 'DELETE', redirect: 'error' })
      setConnections(current => current?.filter(c => c.id !== connection.id))
      toast.success(zh ? '已撤銷連線' : 'Connection revoked')
    } catch {
      toast.error(zh ? '無法確認撤銷結果，請核對連線清單。' : 'Revocation unconfirmed. Check the connection list.')
    } finally {
      setRevoking(false)
    }
  }

  return (
    <section className="grid gap-4 border-t pt-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-8">
      <div className="space-y-2">
        <h2 className="text-base font-semibold">{zh ? '已授權的連線' : 'Authorized connections'}</h2>
        <p className="text-muted-foreground">{zh ?
          '工具名稱由應用程式自行提供，未經驗證。撤銷權限無法收回已傳出的資料。' :
          'Tools provide their own names. They are unverified. Revoking access cannot recall shared data.'}</p>
        <Button variant="outline" className="max-sm:h-11" disabled={loading || revoking} onClick={() => setRefresh(n => n + 1)}>
          <RefreshCw />{zh ? '重新整理' : 'Refresh'}
        </Button>
      </div>
      <div className="min-w-0" aria-busy={loading || revoking}>
        {failed ? <p role="alert">{zh ? '無法取得最新清單，請重新整理。' : 'Could not load connections. Refresh to try again.'}</p> :
          !connections ? <p role="status">{zh ? '正在讀取連線…' : 'Loading connections…'}</p> :
          connections.length === 0 ? <p className="rounded-lg border p-4 text-muted-foreground">
            {zh ? '尚無連線。完成工具授權後，可在這裡查看或撤銷權限。' : 'No connections yet. Once authorized, you can review or revoke access here.'}
          </p> :
          <ul className="divide-y">
            {connections.map(c => (
              <li key={c.id} className="grid gap-2 py-4 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="min-w-0 font-semibold [overflow-wrap:anywhere]"><bdi>{c.clientName}</bdi></h3>
                  <Button variant="outline" className="text-destructive max-sm:h-11" disabled={loading || revoking}
                    onClick={() => void revoke(c)}>{zh ? '撤銷' : 'Revoke'}</Button>
                </div>
                {c.pending && <p role="status" className="font-medium">{zh ? '等待工具完成連線' : 'Waiting for the tool to connect'}</p>}
                <p>{labels[c.mode]}{c.templates && (zh ? ' · 可用範本或 ZIP 建立專案與轉換版本' : ' · Can create or convert drafts with templates or ZIP files')}</p>
                <ul className="space-y-1">
                  {c.projects.map(project => (
                    <li key={project.id} className="flex items-baseline justify-between gap-3">
                      <a className="min-w-0 underline-offset-4 hover:underline [overflow-wrap:anywhere]" href={'#/project/' + encodeURIComponent(project.id)}>
                        <bdi>{project.name}</bdi> · <bdi>{project.label}</bdi>
                        <code className="block text-xs text-muted-foreground" dir="ltr">{project.id}</code>
                      </a>
                      <span className="shrink-0 text-xs text-muted-foreground">{project.editable ?
                        (zh ? '可直接編輯' : 'Editable') : (zh ? '不可直接編輯' : 'No direct edits')}</span>
                    </li>
                  ))}
                </ul>
                <p className="flex flex-wrap gap-x-4 text-xs text-muted-foreground tabular-nums">
                  <span>{zh ? '到期 ' : 'Expires '}<time dateTime={c.expiresAt}>{date(c.expiresAt)}</time></span>
                  <span>{c.lastUsedAt ? <>{zh ? '上次使用 ' : 'Last used '}<time dateTime={c.lastUsedAt}>{date(c.lastUsedAt)}</time></> :
                    (zh ? '尚未使用' : 'Never used')}</span>
                </p>
              </li>
            ))}
          </ul>}
      </div>
    </section>
  )
}

export default function AgentSettingsPage() {
  const zh = getLocale() === 'zh-TW'
  return (
    <div className="grid grid-cols-1 gap-6 text-sm">
      <DesktopDevices />
      <Setup />
      <Connections />
      <AgentSuggestions />
      <p className="border-t pt-5 text-muted-foreground">{zh ?
        '要讓編輯者連接自己的 AI，請由擁有者在該草稿的「共用」中開啟權限。' :
        'To let editors connect their own AI, the owner can enable access in the draft’s Share dialog.'}</p>
    </div>
  )
}
