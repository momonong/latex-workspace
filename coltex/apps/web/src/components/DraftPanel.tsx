// LaTeX Workspace · 2026-12-23 · Switch between independent, editable versions.
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { Check, Columns2, ExternalLink, Pencil, Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import type { ProjectMeta, ProjectSummary } from '@coltex/shared'
import { api, ApiError } from '../lib/api.ts'
import { timeAgo } from '../lib/format.ts'
import { getLocale, intlLocale, t } from '../lib/i18n.ts'
import { navigate } from '../lib/router.ts'
import { nextLabel } from './drafts.ts'
import { Button } from './ui/button.tsx'
import { Input } from './ui/input.tsx'
import { Spinner } from './ui/spinner.tsx'

type Props = {
  project: ProjectMeta
  owner: boolean
  blocked?: string
  compact: boolean
  onClose: () => void
  onRenamed: (project: ProjectMeta) => void
  onCompare: (versions: ProjectSummary[]) => void
}

export function DraftPanel({ project, owner, blocked, compact, onClose, onRenamed, onCompare }: Props) {
  const zh = getLocale() === 'zh-TW'
  const [versions, setVersions] = useState<ProjectSummary[]>()
  const [reload, setReload] = useState(0)
  const [loadFailed, setLoadFailed] = useState(false)
  const [form, setForm] = useState<'create' | 'rename'>()
  const [label, setLabel] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const canSwitch = useRef(false)
  // A long copy can finish after a disconnect, further typing, or leaving this panel.
  useLayoutEffect(() => {
    canSwitch.current = !blocked
    return () => { canSwitch.current = false }
  }, [blocked])
  useEffect(() => {
    let live = true
    setLoadFailed(false)
    api.listProjects().then(items => {
      if (!live) return
      const source = items.find(p => p.id === project.id)
      if (!source) return setLoadFailed(true)
      const group = source.draft?.group
      setVersions(items.filter(p => p.id === source.id || (
        group && p.draft?.group === group && p.ownerId === source.ownerId &&
        !p.trashed && !p.archived && (p.role === 'owner' || p.role === 'editor')
      )).sort((a, b) => a.createdAt.localeCompare(b.createdAt)))
    }, () => { if (live) setLoadFailed(true) })
    return () => { live = false }
  }, [project.id, project.draft?.group, project.draft?.label, reload])
  useEffect(() => {
    const refresh = () => setReload(n => n + 1)
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])

  const current = versions?.find(p => p.id === project.id)?.draft?.label ?? project.draft?.label ?? 'A'
  const creating = form === 'create'
  const rename = zh ? '重新命名目前版本' : 'Rename current version'
  const openVersion = (id: string) => {
    if (canSwitch.current) navigate('/project/' + id + (compact ? '' : '?versions'))
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const name = label.trim().normalize('NFC')
    if (!form || busy || blocked || !name) return
    setError('')
    setBusy(true)
    try {
      if (creating) {
        const created = await api.createDraft(project.id, name)
        if (canSwitch.current) openVersion(created.id)
        else toast.success(zh ? '已建立版本「' + name + '」，目前仍在原版。' : 'Created “' + name + '”. The original remains open.')
      } else {
        onRenamed(await api.renameDraft(project.id, name))
      }
      setForm(undefined)
      setReload(n => n + 1)
    } catch (e) {
      if (e instanceof ApiError && e.status === 400) {
        setError(zh ? '請使用不含控制字元的版本名稱，最多 60 字。' : 'Use up to 60 characters without control characters.')
      } else if (e instanceof ApiError && e.status === 409) {
        setError(e.message === 'A version with this name already exists'
          ? zh ? '已有同名版本，請換個名稱。' : 'Name taken. Choose a different version name.'
          : zh ? '原版設定已變更，請重新確認後再試。' : 'The source settings changed. Check them and try again.')
        setReload(n => n + 1)
      } else {
        setError(zh ? '無法確認操作結果。請重新整理版本清單後再試。' : 'Could not confirm the result. Refresh the version list before retrying.')
        setReload(n => n + 1)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <aside className="flex h-full min-h-0 flex-col bg-card" aria-label={zh ? '專案版本' : 'Project versions'}>
      <header className="flex h-[49px] shrink-0 items-center justify-between border-b pr-2 pl-4">
        <h2 className="font-semibold">{zh ? '版本' : 'Versions'}</h2>
        <Button variant="ghost" size="icon" className="max-md:size-11" aria-label={t('Close')} onClick={onClose}><X /></Button>
      </header>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {loadFailed ? (
          <div role="alert" className="space-y-2 text-sm">
            <p>{zh ? '無法載入版本清單。' : 'Could not load versions.'}</p>
            <Button variant="outline" onClick={() => setReload(n => n + 1)}>{zh ? '重試' : 'Retry'}</Button>
          </div>
        ) : !versions ? <Spinner className="mx-auto mt-4" /> : (
          <>
            {blocked && <p role="status" className="mb-3 text-sm text-muted-foreground">{blocked}</p>}
            {owner && !form && (
              <Button className="mb-3 w-full max-md:h-11" variant="outline" disabled={!!blocked} onClick={() => {
                setLabel(nextLabel(versions))
                setForm('create')
                setError('')
              }}>
                <Plus />{zh ? '新增版本' : 'New version'}
              </Button>
            )}
            {owner && form && (
              <form onSubmit={submit} className="mb-3 space-y-2 border-b pb-3" onKeyDown={e => {
                if (e.key === 'Escape' && !busy) setForm(undefined)
              }}>
                <label className="block text-sm font-medium" htmlFor="draft-label">
                  {creating ? (zh ? '新版本名稱' : 'New version name') : rename}
                </label>
                <Input id="draft-label" className="max-md:h-11" required autoFocus maxLength={60} value={label} disabled={busy}
                  onFocus={e => e.target.select()} onChange={e => { setLabel(e.target.value); setError('') }} />
                {creating && <p className="text-xs leading-relaxed wrap-anywhere text-muted-foreground">
                  {zh ? '複製「' + current + '」的檔案與編譯設定。新版只有你能開啟，需另外分享。'
                    : 'Copy files and settings from “' + current + '”. Only you can open the new version until you share it.'}
                </p>}
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                <div className="flex flex-wrap justify-end gap-1 max-md:[&_button]:h-11">
                  <Button type="button" variant="ghost" disabled={busy} onClick={() => setForm(undefined)}>{t('Cancel')}</Button>
                  <Button disabled={busy || !!blocked || !label.trim()}>
                    {busy && <Spinner />}{creating ? (zh ? '建立並切換' : 'Create and switch') : t('Save')}
                  </Button>
                </div>
              </form>
            )}
            {!form && versions.length > 1 && versions.some(v => v.id === project.id && !v.archived && !v.trashed) && (
              <Button className="mb-3 w-full max-md:h-11" variant="secondary" disabled={!!blocked}
                onClick={() => onCompare(versions)}>
                <Columns2 />{zh ? '比較版本' : 'Compare versions'}
              </Button>
            )}
            <ul className="space-y-1">
              {versions.map(v => {
                const active = v.id === project.id
                const name = v.draft?.label ?? 'A'
                const openTab = zh ? '另開分頁檢視「' + name + '」' : 'Open “' + name + '” in a new tab'
                const details = <>
                  <span className="block truncate font-medium" title={name}>{name}</span>
                  <time className="mt-1 block truncate text-xs text-muted-foreground" dateTime={v.updatedAt}
                    title={new Date(v.updatedAt).toLocaleString(intlLocale())}>{timeAgo(v.updatedAt)}</time>
                </>
                return (
                  <li key={v.id} className={'flex items-center gap-1 rounded-md pr-1 ' + (active ? 'bg-accent text-accent-foreground' : 'hover:bg-muted')}>
                    {active ? <>
                      <div aria-current="true" className="min-w-0 flex-1 py-2.5 pl-3">{details}</div>
                      <span className="flex items-center gap-1 pr-1 text-xs font-medium"><Check className="size-3.5" />{zh ? '目前' : 'Current'}</span>
                      {owner && <Button size="icon" variant="ghost" className="max-md:size-11" disabled={!!form || !!blocked} title={rename} aria-label={rename}
                        onClick={() => { setLabel(name); setError(''); setForm('rename') }}><Pencil /></Button>}
                    </> : <>
                      <button className="min-w-0 flex-1 rounded-md py-2.5 pl-3 text-left disabled:opacity-50"
                        aria-label={zh ? '切換至「' + name + '」' : 'Switch to “' + name + '”'}
                        disabled={!!blocked || !!form} onClick={() => openVersion(v.id)}>{details}</button>
                      <Button asChild variant="ghost" size="icon" className="text-muted-foreground max-md:size-11">
                        <a href={'#/project/' + v.id} target="_blank" rel="noopener noreferrer" title={openTab} aria-label={openTab}><ExternalLink /></a>
                      </Button>
                    </>}
                  </li>
                )
              })}
            </ul>
            {!form && <p className="mt-4 border-t px-1 pt-3 text-xs leading-relaxed text-muted-foreground">
              {versions.length > 1
                ? zh ? '比較段落、PDF 和引用。採用段落只會更新目前版本。' : 'Compare text, PDFs and citations. Apply changes to the current version only.'
                : owner ? zh ? '從目前內容建立另一版，分開編輯與編譯，原版會保留。' : 'Start another version from this one. Each keeps its own edits and PDF.'
                : zh ? '只有擁有者能新增版本。這裡只會列出你能編輯的版本。' : 'Only the owner can create versions. You will see versions you can edit.'}
            </p>}
          </>
        )}
      </div>
    </aside>
  )
}
