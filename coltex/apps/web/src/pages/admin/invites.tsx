// LaTeX Workspace · 2026-12-20 · Site invitations are independent of project access.
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link2, MailPlus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { AllowanceFields } from './allowances'
import type { Invite, InviteRole, WorkspaceAllowance } from '@coltex/shared'
import { confirmDialog } from '@/components/confirm'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, request } from '@/lib/api'
import { LinkList } from '@/components/link-list'
import { timeAgo } from '@/lib/format'
import type { SessionUser } from '@/lib/auth'
import { getLocale, t } from '@/lib/i18n'
import { ROLE_NAME } from '@/lib/roles'

function status(i: Invite): { label: string; variant: 'default' | 'secondary' | 'outline' | 'destructive' } {
  if (i.usedAt) return { label: t('Accepted'), variant: 'secondary' }
  if (new Date(i.expiresAt) < new Date()) return { label: t('Expired'), variant: 'outline' }
  return { label: t('Pending'), variant: 'default' }
}

const initial = { inviteLimit: 0, aiEnabled: false, budgetCents: 0 }
type Slots = { reserved: number; accepted: number; inviteLimit: number }

export function AdminInvitesPage({ user }: { user: SessionUser }) {
  const isAdmin = user.role === 'admin'
  const zh = getLocale() === 'zh-TW'
  const [grant, setGrant] = useState<WorkspaceAllowance>(initial)
  const [slots, setSlots] = useState<Slots>()
  const remaining = slots ? Math.max(0, slots.inviteLimit - slots.reserved - slots.accepted) : 0
  const [invites, setInvites] = useState<Invite[]>()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<InviteRole>('user')
  const [days, setDays] = useState('7')
  const [busy, setBusy] = useState(false)
  /** The invitation whose links are open (the one just created opens by itself). */
  const [linksFor, setLinksFor] = useState<string>()

  const load = useCallback(
    () =>
      Promise.all([api.listInvites(), isAdmin ? undefined : request<Slots>('/api/admin/invitation-slots')]).then(
        ([list, counts]) => {
          setSlots(counts)
          setInvites(list)
          return list
        },
        e => {
          toast.error((e as Error).message)
          return undefined
        },
      ),
    [isAdmin],
  )
  useEffect(() => void load(), [load])

  const create = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      const { token } = await api.createInvite({
        email: email.trim() || undefined,
        role: isAdmin ? role : 'user',
        expiresInDays: Number(days),
        aiGroupId: null,
        allowance: isAdmin ? { ...grant, inviteLimit: role === 'manager' ? grant.inviteLimit : 0 } : undefined,
      })
      setEmail('')
      setGrant(initial)
      setRole('user')
      const list = await load()
      setLinksFor(list?.find(i => i.token === token)?.id)
    } catch (err) {
      toast.error((err as Error).message)
      await load()
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (i: Invite) => {
    const ok = await confirmDialog({
      title: t('Revoke this invitation?'),
      description: t('The link stops working immediately.'),
      confirmLabel: t('Revoke'),
      destructive: true,
    })
    if (!ok) return
    try {
      await api.revokeInvite(i.id)
      toast.success(t('Invitation revoked'))
    } catch (e) {
      toast.error((e as Error).message)
    }
    await load()
  }

  return (
    <>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <div className="grid h-fit gap-6">
          <Card className="h-fit">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <MailPlus className="size-4 text-primary" /> {t('New invitation')}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={create} className="grid gap-4">
                {isAdmin ? (
                  <Button type="button" variant="outline" className="h-auto min-h-11 flex-wrap bg-muted text-foreground"
                    disabled={busy} onClick={() => {
                      setRole('manager')
                      setGrant({ inviteLimit: 5, aiEnabled: true, budgetCents: 10000 })
                    }}>
                    {zh ? '預設試用設定' : 'Default trial settings'}
                  </Button>
                ) : (
                  <div className="grid gap-1 rounded-lg bg-muted p-3 text-sm">
                    <strong className="tabular-nums">{zh ? '一般成員邀請' : 'Member invitations'} · {slots ?
                      (zh ? `剩餘 ${remaining} / ${slots.inviteLimit} 名` : `${remaining} / ${slots.inviteLimit} left`) : '—'}</strong>
                    {slots && <span className="text-muted-foreground">{zh ?
                      `已註冊 ${slots.accepted} 人，待用 ${slots.reserved} 份。每條連結限一人，過期或撤銷未使用的連結會歸還名額。` :
                      `${slots.accepted} registered, ${slots.reserved} pending. Each link admits one person. Unused slots return on expiry or revocation.`}</span>}
                    <span>{zh ? '成員可自建專案。要一起編輯，請另外在專案內共用。' :
                      'Members can create their own projects. Share a project separately to edit together.'}</span>
                  </div>
                )}
                <Field>
                  <FieldLabel htmlFor="invite-email">{t('Email (optional)')}</FieldLabel>
                  <Input id="invite-email" type="email" value={email} onChange={e => setEmail(e.target.value)} />
                  <FieldDescription>
                    {getLocale() === 'zh-TW' ? '留空即可只用使用者名稱註冊。填寫後會綁定此信箱。系統不寄信，請私下傳送連結。' :
                      'Leave blank for username-only registration. Otherwise the account must use this email. Send the link privately. No email is sent.'}
                  </FieldDescription>
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  {isAdmin && (
                    <Field>
                      <FieldLabel>{t('Role')}</FieldLabel>
                      <Select value={role} onValueChange={v => { setRole(v as InviteRole); setGrant(initial) }}>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="user">{t('Member')}</SelectItem>
                          <SelectItem value="manager">{zh ? '團隊管理員' : 'Team manager'}</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                  )}
                  <Field>
                    <FieldLabel>{t('Expires')}</FieldLabel>
                    <Select value={days} onValueChange={setDays}>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="1">{t('In 1 day')}</SelectItem>
                        <SelectItem value="7">{t('In 7 days')}</SelectItem>
                        <SelectItem value="30">{t('In 30 days')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
                {isAdmin && <>
                  {role === 'manager' && <p className="text-sm">{zh ?
                    '團隊管理員只能發一般成員邀請，不會取得成員的專案。' :
                    'Team managers can invite members only. Projects stay private.'}</p>}
                  <AllowanceFields manager={role === 'manager'} value={grant} onChange={setGrant} />
                  {grant.aiEnabled && <p className="text-sm text-muted-foreground">{zh ?
                    '僅限贈額可用期間。專案擁有者須開啟雲端寫作，使用者每次送出前都要確認內容。' :
                    'Requires available grant credit. The project owner enables cloud writing and each user confirms what to share before every request.'}</p>}
                </>}
                <Button type="submit" className="max-sm:h-11" disabled={busy || (!isAdmin && !remaining)}>
                  {busy ? <Spinner /> : <Link2 />} {t('Create link')}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>

        {/* Columns follow the card's width (container queries), not the window's. */}
        <Card className="@container gap-0 overflow-hidden py-0">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableHead className="pl-4">{t('For')}</TableHead>
                <TableHead className="@max-md:hidden">{t('Role')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead className="@max-2xl:hidden">{t('Created')}</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {invites?.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="py-10 text-center text-sm text-muted-foreground">
                    {t('No invitations yet.')}
                  </TableCell>
                </TableRow>
              )}
              {invites?.map(i => {
                const s = status(i)
                return (
                  <TableRow key={i.id}>
                    <TableCell className="w-full max-w-0 pl-4">
                      <div className="truncate font-medium">{i.email ?? t('Anyone with the link')}</div>
                      {i.allowance && !i.usedAt && <div className="text-xs tabular-nums text-muted-foreground">
                        {i.role === 'manager' && (zh ? `可邀 ${i.allowance.inviteLimit} 人 · ` : `${i.allowance.inviteLimit} seats · `)}
                        {i.allowance.aiEnabled ? `AI ≤ US$${(i.allowance.budgetCents / 100).toFixed(2)}` : (zh ? 'AI 關閉' : 'AI off')}
                      </div>}
                      <div className="truncate text-xs text-muted-foreground">
                        <span className="@md:hidden">{t(ROLE_NAME[i.role] ?? 'Member')} · </span>
                        {i.usedAt ? t('Used by {email}', { email: i.usedByUsername ? '@' + i.usedByUsername : t('a deleted user') }) : t('Expires {when}', { when: timeAgo(i.expiresAt) })}
                      </div>
                    </TableCell>
                    <TableCell className="@max-md:hidden">{t(ROLE_NAME[i.role] ?? 'Member')}</TableCell>
                    <TableCell>
                      <Badge variant={s.variant}>{s.label}</Badge>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground @max-2xl:hidden">{timeAgo(i.createdAt)}</TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-0.5">
                        {i.token && (
                          <Popover open={linksFor === i.id} onOpenChange={open => setLinksFor(open ? i.id : undefined)}>
                            <PopoverTrigger asChild>
                              <Button variant="ghost" size="sm" aria-label={t('Invitation link')}>
                                <Link2 /> <span className="@max-md:hidden">{t('Link')}</span>
                              </Button>
                            </PopoverTrigger>
                            <PopoverContent align="end" className="grid w-[30rem] max-w-[calc(100vw-2rem)] gap-2">
                              <p className="text-sm font-medium">{t('Invitation link')}</p>
                              <LinkList format={base => `${base}/#/invite/${i.token}`} copiedMessage={t('Invitation link copied')} />
                            </PopoverContent>
                          </Popover>
                        )}
                        {!i.usedAt && (
                          <Button variant="ghost" size="icon-sm" onClick={() => void revoke(i)} aria-label={t('Revoke')}>
                            <Trash2 />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </Card>
      </div>
    </>
  )
}
