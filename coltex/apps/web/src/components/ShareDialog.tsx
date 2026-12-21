// LaTeX Workspace · 2026-12-20 · Explain the boundary between draft files and review copies.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Crown, Ellipsis, Link2, Plus, UserMinus, UserPlus, Users } from 'lucide-react'
import { toast } from 'sonner'
import type { ProjectGroupShare, ProjectMember, ProjectRole, ShareRole } from '@coltex/shared'
import { copyText } from '../lib/clipboard.ts'
import { api } from '../lib/api.ts'
import { getLocale, inSentence, plural, t, tk } from '../lib/i18n.ts'
import { confirmDialog } from './confirm.tsx'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select.tsx'
import { PersonPicker, type Picked, type PickedGroup } from './person-picker.tsx'
import { UserAvatar } from './user-avatar.tsx'

// Translated at render with t().
const ROLE_TEXT: Record<ProjectRole, string> = { owner: tk('Owner'), editor: tk('Can edit'), reviewer: tk('Can review'), viewer: tk('Can view') }
function roleHelp(role: ShareRole) {
  const zh = getLocale() === 'zh-TW'
  switch (role) {
    case 'editor':
      return zh ? '可共同編輯草稿及專案檔案。' : 'Can edit the working draft and project files.'
    case 'reviewer':
      return zh ? '只能檢視送審版、留言及提出修改建議。' : 'Can comment and suggest changes on review copies only.'
    case 'viewer':
      return zh ? '只能閱讀送審版 PDF。' : 'Can read the review PDF only.'
  }
}

function RoleSelect({ value, onChange, size = 'default' }: { value: ShareRole; onChange: (r: ShareRole) => void; size?: 'sm' | 'default' }) {
  return (
    <Select value={value} onValueChange={v => onChange(v as ShareRole)}>
      <SelectTrigger size={size} className="w-32 shrink-0" aria-label={t('Permission')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(['editor', 'reviewer', 'viewer'] as const).map(r => (
          <SelectItem key={r} value={r}>
            {t(ROLE_TEXT[r])}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function ShareDialog({
  projectId,
  projectName,
  userId,
  canManage,
  open,
  onOpenChange,
  onChanged,
}: {
  projectId: string
  projectName?: string
  userId: string
  canManage: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Membership or ownership changed (the caller may need to reload its role). */
  onChanged?: () => void
}) {
  const [members, setMembers] = useState<ProjectMember[]>()
  const [shares, setShares] = useState<ProjectGroupShare[]>([])
  const [myGroups, setMyGroups] = useState<PickedGroup[]>([])
  const [text, setText] = useState('')
  const [recipient, setRecipient] = useState<Picked>()
  const [role, setRole] = useState<ShareRole>('reviewer')
  const zh = getLocale() === 'zh-TW'
  const exclude = useMemo(() => new Set([...(members ?? []).map(m => m.userId), ...shares.map(s => s.groupId)]), [members, shares])

  const load = useCallback(async () => {
    const [m, s] = await Promise.all([api.listMembers(projectId), api.projectGroups(projectId)])
    setMembers(m)
    setShares(s)
  }, [projectId])
  useEffect(() => {
    // The groups the owner can share with: those they have joined.
    if (open && canManage)
      api.myGroups().then(
        gs => setMyGroups(gs.filter(g => g.status === 'joined').map(g => ({ id: g.id, name: g.name, members: g.members.filter(m => m.status === 'joined').length }))),
        () => setMyGroups([]),
      )
  }, [open, canManage])
  useEffect(() => {
    if (open) {
      setRole('reviewer')
      setText('')
      setRecipient(undefined)
      load().catch(e => toast.error((e as Error).message))
    }
  }, [load, open])

  const run = async (fn: () => Promise<unknown>, success?: string) => {
    try {
      await fn()
      if (success) toast.success(success)
      await load()
      return true
    } catch (err) {
      toast.error((err as Error).message)
      return false
    }
  }

  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (!recipient) return
    const added = recipient.kind === 'group'
      ? await run(() => api.shareWithGroup(projectId, recipient.group.id, role), t('Shared with {group}', { group: recipient.group.name }))
      : await run(() => api.addMember(projectId, { userId: recipient.user.id, role }), t('Added {email}', { email: '@' + recipient.user.username }))
    if (added) {
      setText('')
      setRecipient(undefined)
      setRole('reviewer')
    }
  }

  const unshare = async (s: ProjectGroupShare) => {
    const ok = await confirmDialog({
      title: t('Stop sharing with {group}?', { group: s.name }),
      description: t('Its members lose access to this project right away, unless they were added on their own.'),
      confirmLabel: t('Stop sharing'),
      destructive: true,
    })
    if (ok) await run(() => api.unshareGroup(projectId, s.groupId), t('No longer shared with {group}', { group: s.name }))
  }

  const makeOwner = async (m: ProjectMember) => {
    const ok = await confirmDialog({
      title: t('Make {name} the owner?', { name: m.name }),
      description: t('They can then share, rename and delete the project. You stay on as an editor.'),
      confirmLabel: t('Transfer ownership'),
    })
    if (ok && (await run(() => api.transferOwnership(projectId, m.userId), t('{name} now owns the project', { name: m.name })))) onChanged?.()
  }

  const remove = async (m: ProjectMember) => {
    const ok = await confirmDialog({
      title: t('Remove {name}?', { name: m.name }),
      description: t('They lose access to this project right away.'),
      confirmLabel: t('Remove'),
      destructive: true,
    })
    if (ok) await run(() => api.removeMember(projectId, m.userId), t('Removed {name}', { name: m.name }))
  }

  const groupList = shares.length > 0 && (
    <div className="grid gap-1">
      {shares.map(s => (
        <div key={s.groupId} className="flex items-center gap-3 rounded-lg px-1 py-1.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Users className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{s.name}</div>
            <div className="truncate text-xs text-muted-foreground">{plural(s.members, '{n} member', '{n} members')}</div>
          </div>
          {canManage ? (
            <>
              <RoleSelect
                size="sm"
                value={s.role}
                onChange={r => void run(() => api.shareWithGroup(projectId, s.groupId, r), t('{name}: {role}', { name: s.name, role: inSentence(t(ROLE_TEXT[r])) }))}
              />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={t('Actions for {name}', { name: s.name })}>
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem variant="destructive" onSelect={() => void unshare(s)}>
                    <UserMinus /> {t('Stop sharing')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ) : (
            <Badge variant="secondary">{t(ROLE_TEXT[s.role])}</Badge>
          )}
        </div>
      ))}
    </div>
  )

  const memberList = (
    <div className="grid gap-1">
      <AnimatePresence initial={false}>
        {members?.map(m => (
          <motion.div
            key={m.userId}
            layout
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, x: -12 }}
            className="flex items-center gap-3 rounded-lg px-1 py-1.5"
          >
            <UserAvatar id={m.userId} name={m.name} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">
                {m.name}
                {m.userId === userId && <span className="font-normal text-muted-foreground"> {t('(you)')}</span>}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {m.viaGroup ? t('{email} · through {group}', { email: '@' + m.username, group: m.viaGroup.name }) : '@' + m.username}
              </div>
            </div>
            {m.role === 'owner' || !canManage || m.viaGroup ? (
              <Badge variant={m.role === 'owner' ? 'default' : 'secondary'}>{t(ROLE_TEXT[m.role])}</Badge>
            ) : (
              <>
                <RoleSelect
                  size="sm"
                  value={m.role as ShareRole}
                  onChange={r => void run(() => api.setMemberRole(projectId, m.userId, r), t('{name}: {role}', { name: m.name, role: inSentence(t(ROLE_TEXT[r])) }))}
                />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label={t('Actions for {name}', { name: m.name })}>
                      <Ellipsis />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => void makeOwner(m)}>
                      <Crown /> {t('Make owner')}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => void remove(m)}>
                      <UserMinus /> {t('Remove')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="size-5 text-primary" /> {projectName ? t('Share “{name}”', { name: projectName }) : t('Share project')}
          </DialogTitle>
          {!canManage && <DialogDescription>{t('Only the owner can invite people or change access.')}</DialogDescription>}
          {canManage && <DialogDescription>
            {zh ? '請在搜尋結果選取已註冊的帳號或群組，設定權限後按「＋」。共同編輯草稿需要帳號。' :
              'Select an account or group from the search results, choose a role and press +. Editing the draft requires an account.'}
          </DialogDescription>}
        </DialogHeader>

        <div className="grid gap-3">
          {canManage && (
            <form onSubmit={add} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2">
              <div className="min-w-0 max-sm:col-span-3">
                <PersonPicker
                  value={text}
                  onChange={v => {
                    setText(v)
                    setRecipient(undefined)
                  }}
                  onPick={p => {
                    setRecipient(p)
                    setText(p.kind === 'group' ? p.group.name : p.user.username)
                  }}
                  exclude={exclude}
                  groups={myGroups}
                  placeholder={zh ? '使用者名稱、顯示名稱或電子郵件' : 'Username, display name or email'}
                />
              </div>
              <RoleSelect value={role} onChange={setRole} />
              <Button type="submit" size="icon" aria-label={t('Add')} disabled={!recipient}>
                <Plus />
              </Button>
              <p className="col-span-3 text-sm text-muted-foreground" aria-live="polite">{roleHelp(role)}</p>
            </form>
          )}
          {groupList}
          {memberList}
          <Button type="button" variant="outline" onClick={async () => {
            const url = window.location.origin + '/#/proof/' + projectId
            if (await copyText(url)) toast.success(zh ? '已複製審閱連結' : 'Review link copied')
            else toast.error(zh ? '無法複製，請從送審頁複製網址。' : 'Copy the address from the review page.')
          }}>
            <Link2/>{zh ? '複製成員審閱連結' : 'Copy member review link'}
          </Button>
          {canManage && (
            <div className="grid gap-2 border-t pt-3">
              <p className="text-sm text-muted-foreground">
                {zh ? '對方沒有帳號？可從送審頁建立訪客連結，邀請對方審閱送審版。' :
                  'For someone without an account, create a guest link on the review page. Guests can only access a review copy.'}
              </p>
              <Button asChild variant="outline">
                <a href={`#/proof/${projectId}`} onClick={() => onOpenChange(false)}>
                  <UserPlus/>{zh ? '前往送審頁邀請訪客' : 'Invite guests on the review page'}
                </a>
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
