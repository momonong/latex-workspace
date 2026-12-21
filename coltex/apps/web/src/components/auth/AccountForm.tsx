// LaTeX Workspace · 2026-12-20 · Account and invitation interface.
import { useState, type FormEvent } from 'react'
import { ArrowRight, Mail, User } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { passwordProblem, SetupBody, Username } from '@coltex/shared'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { authErrorText } from '@/lib/auth-errors'
import { getLocale, t } from '@/lib/i18n'
import { PasswordInput } from './PasswordInput'
import { PasswordStrength } from './PasswordStrength'

/** Username and password form shared by first-run setup and invite acceptance. */
export function AccountForm({
  submitLabel,
  fixedEmail,
  onSubmit,
}: {
  submitLabel: string
  fixedEmail?: string | null
  onSubmit: (input: SetupBody) => Promise<void>
}) {
  const zh = getLocale() === 'zh-TW'
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState(fixedEmail ?? '')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!Username.safeParse(username).success) return setError(authErrorText('Username is invalid'))
    const problem = passwordProblem(password)
    if (problem) return setError(authErrorText(problem))
    if (password !== confirm) return setError(authErrorText('Passwords do not match'))
    const body = { username: username.trim(), email: email.trim() || undefined, password }
    if (!SetupBody.safeParse(body).success) return setError(authErrorText('Invalid email address'))
    setBusy(true)
    setError(undefined)
    try {
      await onSubmit(body)
    } catch (err) {
      setError(authErrorText((err as Error).message))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="username">{zh ? '使用者名稱' : 'Username'}</FieldLabel>
          <InputGroup className="h-10 bg-card">
            <InputGroupInput id="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required
              value={username} onChange={e => setUsername(e.target.value)} aria-describedby="username-hint" />
            <InputGroupAddon>
              <User />
            </InputGroupAddon>
          </InputGroup>
          <FieldDescription id="username-hint">
            {zh ? '限 1–32 字。以英文字母、數字或漢字開頭，可含 . _ -，英文不分大小寫。' :
              'Use 1–32 characters. Start with a letter (A–Z), number or Chinese character. Dots, underscores and hyphens are allowed. Case is ignored.'}
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="email">{fixedEmail ? t('Email') : t('Email (optional)')}</FieldLabel>
          <InputGroup className="h-10 bg-card" data-disabled={!!fixedEmail}>
            <InputGroupInput
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              readOnly={!!fixedEmail}
              onChange={e => setEmail(e.target.value)}
            />
            <InputGroupAddon>
              <Mail />
            </InputGroupAddon>
          </InputGroup>
          {fixedEmail && <FieldDescription>{t('This invitation is for this address.')}</FieldDescription>}
        </Field>
        <Field>
          <FieldLabel htmlFor="password">{t('Password')}</FieldLabel>
          <PasswordInput id="password" autoComplete="new-password" required value={password} onChange={e => setPassword(e.target.value)} />
          <PasswordStrength password={password} />
        </Field>
        <Field>
          <FieldLabel htmlFor="confirm">{t('Confirm password')}</FieldLabel>
          <PasswordInput id="confirm" autoComplete="new-password" required value={confirm} onChange={e => setConfirm(e.target.value)} />
        </Field>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Button type="submit" size="lg" disabled={busy} className="h-10 w-full">
          {busy ? <Spinner /> : null} {submitLabel} {!busy && <ArrowRight />}
        </Button>
      </FieldGroup>
    </form>
  )
}
