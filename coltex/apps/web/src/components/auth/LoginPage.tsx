// LaTeX Workspace · 2026-12-20 · Account and invitation interface.
import { useState, type FormEvent } from 'react'
import { ArrowRight, User } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { solveChallenge } from 'altcha-lib/v1'
import type { SignInChallenge } from '@coltex/shared'
import { authClient } from '@/lib/auth'
import { authErrorText, signInWaitText } from '@/lib/auth-errors'
import { getLocale, t } from '@/lib/i18n'
import { AuthLayout } from './AuthLayout'
import { PasswordInput } from './PasswordInput'
import { TwoFactorStep } from './TwoFactorStep'

/** What the server adds to a refused sign-in (auth/sign-in-guard.ts on the server). */
type Refusal = { code?: string; message?: string; retryAfter?: number; challenge?: SignInChallenge }

/** The proof of work asked for after a few failed sign-ins: found in the browser, sent as ALTCHA's payload. */
async function solve(challenge: SignInChallenge): Promise<string | null> {
  const solution = await solveChallenge(challenge.challenge, challenge.salt, challenge.algorithm, challenge.maxnumber).promise
  return solution ? btoa(JSON.stringify({ ...challenge, number: solution.number })) : null
}

export function LoginPage({ onSignedIn }: { onSignedIn: () => void }) {
  return (
    <AuthLayout title={t('Sign in to {name}', { name: 'LaTeX Workspace' })}>
      <LoginForm onSignedIn={onSignedIn} hint={getLocale()==='zh-TW'
        ? '訪客請直接開啟作者提供的連結。需要帳號時，請管理員邀請你。'
        : 'Guests can open the link from the author directly. Ask an administrator for an account invitation.'} />
    </AuthLayout>
  )
}

/** Username or email and password sign-in, shared by the login and join pages. */
export function LoginForm({ onSignedIn, hint, submitLabel }: { onSignedIn: () => void; hint?: string; submitLabel?: string }) {
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [codeStep, setCodeStep] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    const login = identifier.trim()
    const attempt = (challenge?: string) => {
      const options = challenge ? { headers: { 'x-coltex-challenge': challenge } } : undefined
      return login.includes('@')
        ? authClient.signIn.email({ email: login, password }, options)
        : authClient.signIn.username({ username: login, password }, options)
    }
    let { data, error } = await attempt()
    // After a few failures the server asks for a proof of work first: done here, then sent again.
    const refused = error as Refusal | null
    if (refused?.code === 'SIGN_IN_CHALLENGE' && refused.challenge) {
      const payload = await solve(refused.challenge)
      ;({ data, error } = payload ? await attempt(payload) : { data: null, error })
    }
    setBusy(false)
    if (error) {
      const r = error as Refusal
      return setError(r.code === 'SIGN_IN_COOLDOWN' ? signInWaitText(r.retryAfter) : authErrorText(error.message || 'Sign-in failed'))
    }
    if (data && 'twoFactorRedirect' in data && data.twoFactorRedirect) return setCodeStep(true)
    onSignedIn()
  }

  if (codeStep)
    return (
      <TwoFactorStep
        onSignedIn={onSignedIn}
        onBack={() => {
          setCodeStep(false)
          setPassword('')
        }}
      />
    )

  return (
      <form onSubmit={submit}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="username">{getLocale() === 'zh-TW' ? '使用者名稱或電子郵件' : 'Username or email'}</FieldLabel>
            <InputGroup className="h-10 bg-card">
              <InputGroupInput id="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required
                value={identifier} onChange={e => setIdentifier(e.target.value)} />
              <InputGroupAddon>
                <User />
              </InputGroupAddon>
            </InputGroup>
          </Field>
          <Field>
            <FieldLabel htmlFor="password">{t('Password')}</FieldLabel>
            <PasswordInput id="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} />
          </Field>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <Button type="submit" size="lg" disabled={busy} className="h-10 w-full">
            {busy ? <Spinner /> : null} {submitLabel ?? t('Sign in')} {!busy && <ArrowRight />}
          </Button>
          {hint && <p className="text-center text-xs leading-5 text-muted-foreground">{hint}</p>}
        </FieldGroup>
      </form>
  )
}
