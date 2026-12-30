// LaTeX Workspace · 2026-12-31 · Personal invitation and GPT grant limits.
import { useEffect, useId, useState, type FormEvent } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import type { ManagedUser, WorkspaceAllowance } from '@coltex/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { ApiError, request } from '@/lib/api'
import { getLocale } from '@/lib/i18n'

type AccountLimits = WorkspaceAllowance & {
  reserved: number
  accepted: number
  available: boolean
  usedCents: number
  heldCents: number
}

function amountUSD(cents: number) {
  return Number.isSafeInteger(cents) ? 'US$' + (cents / 100).toFixed(2) : '—'
}

type FieldsProps = {
  value: WorkspaceAllowance
  onChange: (value: WorkspaceAllowance) => void
  manager: boolean
}

// Keep partial and out-of-range input visible for native form validation.
// Only valid, integral cents or seats reach the parent form.
function LimitField({ label, hint, value, dollars, onChange }: {
  label: string
  hint: string
  value: number
  dollars?: boolean
  onChange: (value: number) => void
}) {
  const id = useId()
  const scale = dollars ? 100 : 1
  const [invalid, setInvalid] = useState<{ previous: number; raw: string }>()
  const editing = invalid !== undefined && invalid.previous === value
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} required type="number" inputMode={dollars ? 'decimal' : 'numeric'} min={0}
        max={dollars ? 10000 : 1000} step={1 / scale} aria-describedby={id + '-help'}
        className="h-10 tabular-nums max-sm:h-11" aria-invalid={editing}
        value={editing ? invalid.raw : value / scale}
        onChange={event => {
          const input = event.currentTarget
          if (!input.validity.valid) {
            setInvalid({ previous: value, raw: input.value })
            return
          }
          setInvalid(undefined)
          onChange(Math.round(input.valueAsNumber * scale))
        }} />
      <FieldDescription id={id + '-help'}>{hint}</FieldDescription>
    </Field>
  )
}

export function AllowanceFields({ value, onChange, manager }: FieldsProps) {
  const zh = getLocale() === 'zh-TW'
  const id = useId()
  return (
    <div className="grid min-w-0 gap-4">
      {manager && <LimitField label={zh ? '邀請名額' : 'Invitation limit'}
        hint={zh ? '0 至 1,000 人，已註冊與待用連結都會占用名額。' :
          '0 to 1,000 people. Registrations and pending links both count.'}
        value={value.inviteLimit} onChange={inviteLimit => onChange({ ...value, inviteLimit })} />}
      <Field orientation="horizontal" className="min-h-9 justify-between gap-4">
        <FieldLabel htmlFor={id}>{zh ? '允許使用 AI 寫作' : 'Allow AI writing'}</FieldLabel>
        <Switch id={id} checked={value.aiEnabled}
          onCheckedChange={aiEnabled => onChange({ ...value, aiEnabled })} />
      </Field>
      <LimitField label={zh ? 'AI 累計上限（美元）' : 'Cumulative AI limit (USD)'} dollars
        hint={zh ? '0 至 10,000 美元，最多兩位小數。這是個人上限，不會占用等額贈額。用量不自動重置。' :
          'US$0 to US$10,000, up to two decimal places. This cap reserves no grant credit. Usage does not reset automatically.'}
        value={value.budgetCents} onChange={budgetCents => onChange({ ...value, budgetCents })} />
    </div>
  )
}

export function LimitsButton({ user }: { user: ManagedUser }) {
  const [open, setOpen] = useState(false)
  const label = getLocale() === 'zh-TW' ? '權限與額度' : 'Access and limits'
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="max-sm:h-11">
          <SlidersHorizontal className="max-sm:hidden" />{label}
        </Button>
      </DialogTrigger>
      {open && <LimitsDialog key={user.id + ':' + user.role} user={user} label={label} close={() => setOpen(false)} />}
    </Dialog>
  )
}

function LimitsDialog({ user, label, close }: { user: ManagedUser; label: string; close: () => void }) {
  const zh = getLocale() === 'zh-TW'
  const manager = user.role === 'manager'
  const url = '/api/admin/users/' + encodeURIComponent(user.id) + '/allowance'
  const [data, setData] = useState<AccountLimits>()
  const [draft, setDraft] = useState<WorkspaceAllowance>()
  const [saving, setSaving] = useState(false)
  const [reload, setReload] = useState(0)
  const [error, setError] = useState('')
  const [needsRead, setNeedsRead] = useState(false)
  useEffect(() => {
    let live = true
    setError('')
    setNeedsRead(false)
    setData(undefined)
    setDraft(undefined)
    request<AccountLimits>(url).then(info => {
      if (!live) return
      const { inviteLimit, aiEnabled, budgetCents } = info
      setData(info)
      setDraft({ inviteLimit, aiEnabled, budgetCents })
    }, () => {
      if (!live) return
      setError(zh ? '無法讀取帳號權限與用量。' : 'Could not load account limits and usage.')
      setNeedsRead(true)
    })
    return () => { live = false }
  }, [url, reload, zh])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || saving || needsRead || !event.currentTarget.reportValidity()) return
    setSaving(true)
    setError('')
    try {
      const { inviteLimit, aiEnabled, budgetCents } = draft
      await request<AccountLimits>(url, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ inviteLimit, aiEnabled, budgetCents }),
      })
      toast.success(zh ? '已儲存權限與額度' : 'Access and limits saved')
      close()
    } catch (e) {
      if (e instanceof ApiError && e.status < 500) setError(e.message)
      else {
        setError(zh ? '無法確認是否儲存成功，請重新讀取後核對。' :
          'Save status unknown. Reload to check the saved limits.')
        setNeedsRead(true)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <DialogContent className="max-h-[92dvh] grid-cols-1 overflow-y-auto sm:max-w-md"
      showCloseButton={!saving} onEscapeKeyDown={e => saving && e.preventDefault()}
      onInteractOutside={e => saving && e.preventDefault()}>
      <DialogHeader className="pr-6">
        <DialogTitle>{label}</DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">{user.name} · @{user.username}</DialogDescription>
      </DialogHeader>
      <form onSubmit={save} className="grid min-w-0 gap-4">
        {data && draft ? (
          <>
            <div className="grid gap-3 rounded-lg bg-muted/60 p-3">
              <dl className="grid gap-2">
                {[...(manager ? [[zh ? '已註冊人數' : 'Registered', data.accepted],
                  [zh ? '待用邀請連結' : 'Pending invitation links', data.reserved]] : []),
                  [zh ? '個人已用' : 'AI used', amountUSD(data.usedCents)],
                  [zh ? '個人預留' : 'AI on hold', amountUSD(data.heldCents)]].map(([name, amount]) => (
                  <div key={name} className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <dt className="text-muted-foreground">{name}</dt>
                    <dd className="font-medium tabular-nums">{amount}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-sm text-muted-foreground">
                {data.available ? (zh ? '全站贈額可用。每次送出時會核對個人與全站額度。' :
                  'Site grant available. Each request checks both the personal and site limits.') :
                  (zh ? '全站贈額暫不可用。可先設定個人上限，AI 送出已暫停。' :
                    'Site grant unavailable. You can set limits while sending is paused.')}
                {data.heldCents > 0 && (zh ? ' 預留金額待結果確認後結算。' : ' Holds await confirmation of request outcomes.')}
              </p>
            </div>
            <fieldset disabled={saving || needsRead} className="min-w-0">
              <AllowanceFields manager={manager} value={draft} onChange={setDraft} />
            </fieldset>
          </>
        ) : !error && <Spinner className="my-6 justify-self-center" />}
        {error && <p role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={close} className="max-sm:h-11">
            {zh ? '取消' : 'Cancel'}
          </Button>
          {needsRead ? (
            <Button type="button" onClick={() => setReload(n => n + 1)} className="max-sm:h-11">
              {zh ? '重新讀取' : 'Reload'}
            </Button>
          ) : (
            <Button type="submit" disabled={saving || !draft} className="max-sm:h-11">
              {saving && <Spinner />}{zh ? '儲存' : 'Save'}
            </Button>
          )}
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
