import { clearLastVisit } from '@/api/last-visit'
import { useRef, useState, useEffect, type ReactNode } from 'react'
import { desktopBridge } from '@/lib/desktop'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from '@tanstack/react-form'
import { ArrowRight } from 'lucide-react'
import { z } from 'zod'

import { login, queryKeys, register, requestPasswordReset, resetPassword, signupRules } from '@/api/queries'
import { ApiError, apiRequest } from '@/api/client'
import type { AuthResponse, VerificationRequired } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LoadingState } from '@/components/status'
import { authBackground } from '@/lib/styles'
import { canSubmitForm, fieldError, fieldErrorClass } from '@/lib/form'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/app-store'

type AuthMode = 'login' | 'register'

const authSchema = z
  .object({
    email: z.email('Enter a valid email address.'),
    password: z.string().min(8, 'Password must be at least 8 characters.'),
    confirmPassword: z.string(),
    invite: z.string(),
  })
  .refine((value) => !value.confirmPassword || value.password === value.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  })

type AuthPageProps = { mode: AuthMode; onModeChange: (mode: AuthMode) => void; /** From an invite link. */ inviteCode?: string }

function WebAuthPage({ mode, onModeChange, inviteCode }: AuthPageProps) {
  const [pendingVerification, setPendingVerification] = useState<VerificationRequired | null>(null)
  /** The email to start from while resetting a password. */
  const [resetting, setResetting] = useState<string | null>(null)
  const queryClient = useQueryClient()
  const setToken = useAppStore((state) => state.setToken)
  const setActiveProfileId = useAppStore((state) => state.setActiveProfileId)

  const rules = useQuery({ queryKey: ['signup-rules', inviteCode], queryFn: ({ signal }) => signupRules(inviteCode, signal), enabled: mode === 'register', retry: false, staleTime: Infinity })
  const invited = mode === 'register' && Boolean(inviteCode)

  const signIn = async (data: AuthResponse) => {
    queryClient.clear()
    setToken(data.token)
    setActiveProfileId(null)
    await queryClient.invalidateQueries({ queryKey: queryKeys.me })
  }

  const mutation = useMutation({
    mutationFn: (value: z.infer<typeof authSchema>) =>
      mode === 'login' ? login(value.email, value.password) : register(value.email, value.password, inviteCode ?? (value.invite.trim() || undefined)),
    onSuccess: async (data) => {
      if ('verification_required' in data) { setPendingVerification(data); return }
      await signIn(data)
    },
  })

  const reason = mutation.error instanceof ApiError ? mutation.error.code : null
  // Also asked for when the server says so, in case the rules could not be read.
  const askForInvite = mode === 'register' && !inviteCode && Boolean(rules.data?.inviteRequired || reason?.startsWith('INVITE_'))
  const emailRefused = reason !== 'INVITE_EMAIL' ? null
    : rules.data?.invitedBy ? `This invite is for a different email. Use the one ${rules.data.invitedBy} invited.` : authError(mutation.error)
  const inviteRefused = reason === 'INVITE_INVALID' && askForInvite ? authError(mutation.error) : null
  const forgetError = () => { if (mutation.isError) mutation.reset() }

  const form = useForm({
    defaultValues: {
      email: '',
      password: '',
      confirmPassword: '',
      invite: '',
    },
    validators: {
      onSubmit: mode === 'register' ? authSchema.refine(value => value.confirmPassword === value.password, { message: 'Repeat your password.', path: ['confirmPassword'] })
        .refine(value => !askForInvite || value.invite.trim(), { message: 'Enter your invite link or code.', path: ['invite'] }) : authSchema,
    },
    onSubmit: ({ value }) => mutation.mutate(value),
  })

  if (pendingVerification) return <VerifyEmailForm key={pendingVerification.challenge} pending={pendingVerification} action={mode === 'register' && rules.data?.inviteRequired ? 'Join Wadi' : 'Verify email'} resend={() => mutation.mutate(form.state.values)} resending={mutation.isPending} resendError={mutation.error} back={() => { setPendingVerification(null); mutation.reset() }} onVerified={signIn} />
  if (resetting !== null) return <ResetPassword initialEmail={resetting} back={() => setResetting(null)} onReset={signIn} />

  if (mode === 'register' && rules.isPending) return <main className={cn('grid min-h-dvh', authBackground)}><LoadingState label={inviteCode ? 'Opening your invite' : 'Loading'} /></main>
  if (mode === 'register' && inviteCode && rules.error) {
    const stopped = rules.error instanceof ApiError && rules.error.code === 'INVITE_INVALID'
    return <AuthShell title={stopped ? 'This invite isn’t working' : 'Couldn’t open this invite'} body={stopped ? 'It may have been used up, ended or turned off. Ask for a new link.' : rules.error.message}>
      {stopped ? <Button className="h-11 w-full rounded-lg" onClick={() => onModeChange('register')}>Go to sign up</Button>
        : <Button className="h-11 w-full rounded-lg" disabled={rules.isFetching} onClick={() => void rules.refetch()}>Try again</Button>}
      <Button variant="link" onClick={() => onModeChange('login')}>Already have an account? Login</Button>
    </AuthShell>
  }

  const title = mode === 'login' ? 'Welcome back' : !invited ? 'Create account' : rules.data?.invitedBy ? `${rules.data.invitedBy} invited you to Wadi` : 'You’re invited to Wadi'
  const body = invited ? 'Make an account to start watching.' :
    mode === 'login'
      ? 'Your films, shows, and saved moments.'
      : 'Make a little room for everything you love to watch.'

  return (
    <main
      className={cn(
        'auth-screen grid min-h-dvh content-center justify-items-center px-5 py-12',
        authBackground,
      )}
    >
      <form
        className="auth-form grid grid-cols-1 min-w-0 w-full max-w-[420px] gap-5 rounded-2xl border border-border bg-card/60 p-7 shadow-2xl sm:p-9"
        onSubmit={(event) => {
          event.preventDefault()
          void form.handleSubmit()
        }}
      >
        <div className="mb-2 grid gap-3 text-left">
          <img src="/favicon.svg" alt="Wadi" className="mb-3 size-14" />
          <h1 className="m-0 text-[28px] font-medium leading-tight tracking-tight [overflow-wrap:anywhere]">{title}</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">{body}</p>
        </div>

        {askForInvite ? (
          <form.Field name="invite">
            {(field) => {
              const problem = fieldError(field) ?? inviteRefused
              return <div className="grid w-full justify-self-center gap-2">
                <Label htmlFor={field.name}>Invite link or code</Label>
                <Input
                  className="h-11 rounded-lg border border-border bg-background/70 px-3 text-base"
                  id={field.name}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => { forgetError(); field.handleChange(event.target.value) }}
                  aria-invalid={problem ? true : undefined}
                  aria-describedby="invite-note"
                />
                <p id="invite-note" role={problem ? 'alert' : undefined} className={problem ? fieldErrorClass : 'text-sm text-muted-foreground'}>{problem ?? 'You need an invite to join Wadi.'}</p>
              </div>
            }}
          </form.Field>
        ) : null}

        <form.Field name="email">
          {(field) => (
            <div className="grid w-full justify-self-center gap-2">
              <Label htmlFor={field.name}>Email</Label>
              <Input
                className="h-11 rounded-lg border border-border bg-background/70 px-3 text-base"
                id={field.name}
                type="email"
                autoComplete="email"
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => { if (emailRefused) forgetError(); field.handleChange(event.target.value) }}
                aria-invalid={field.state.meta.errors.length || emailRefused ? true : undefined}
                aria-describedby={emailRefused ? 'email-refused' : undefined}
              />
              {fieldError(field) ? <p className={fieldErrorClass}>{fieldError(field)}</p> : emailRefused ? <p id="email-refused" role="alert" className={cn(fieldErrorClass, '[overflow-wrap:anywhere]')}>{emailRefused}</p> : null}
            </div>
          )}
        </form.Field>

        <form.Field name="password">
          {(field) => (
            <div className="grid w-full justify-self-center gap-2">
              <Label htmlFor={field.name}>Password</Label>
              <Input
                className="h-11 rounded-lg border border-border bg-background/70 px-3 text-base"
                id={field.name}
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
                aria-invalid={field.state.meta.errors.length ? true : undefined}
              />
              {fieldError(field) ? <p className={fieldErrorClass}>{fieldError(field)}</p> : null}
            </div>
          )}
        </form.Field>

        {mode === 'register' ? (
          <form.Field name="confirmPassword">
            {(field) => (
              <div className="grid w-full justify-self-center gap-2">
                <Label htmlFor={field.name}>Repeat password</Label>
                <Input
                className="h-11 rounded-lg border border-border bg-background/70 px-3 text-base"
                  id={field.name}
                  type="password"
                  autoComplete="new-password"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  aria-invalid={field.state.meta.errors.length ? true : undefined}
                />
                {fieldError(field) ? <p className={fieldErrorClass}>{fieldError(field)}</p> : null}
              </div>
            )}
          </form.Field>
        ) : null}

        {mutation.error && !emailRefused && !inviteRefused ? <p role="alert" className="min-w-0 w-full break-words text-sm text-destructive">{authError(mutation.error)}</p> : null}

        <form.Subscribe selector={(state) => ({ canSubmit: state.canSubmit, isSubmitting: state.isSubmitting })}>
          {(state) => (
            <Button className="mt-1 h-11 w-full justify-self-center rounded-lg font-medium" type="submit" disabled={!canSubmitForm(state, mutation.isPending)}>
              {mutation.isPending ? 'Working' : mode === 'login' ? 'Login' : invited ? 'Continue' : 'Register'}
              {invited ? null : <ArrowRight aria-hidden="true" />}
            </Button>
          )}
        </form.Subscribe>

        {mode === 'login' ? <Button className="-mb-4 w-full" variant="link" type="button" onClick={() => { forgetError(); setResetting(form.state.values.email.trim()) }}>Forgot password?</Button> : null}
        <Button
          className="w-full justify-self-center"
          variant="link"
          type="button"
          onClick={() => onModeChange(mode === 'login' ? 'register' : 'login')}
        >
          {mode === 'login' ? 'Need an account? Register' : 'Already have an account? Login'}
        </Button>
        <p className="text-xs leading-relaxed text-muted-foreground">{mode === 'register' ? 'By creating an account, you agree to the ' : ''}<a href="/terms" className="underline underline-offset-4">Terms of service</a>{mode === 'register' ? '. Read our ' : ' · '}<a href="/privacy" className="underline underline-offset-4">Privacy policy</a>.</p>
      </form>
    </main>
  )
}

function VerifyEmailForm({ pending, action, resend, resending, resendError, back, onVerified }: { pending: VerificationRequired; action: string; resend: () => void; resending: boolean; resendError: unknown; back: () => void; onVerified: (data: AuthResponse) => Promise<void> }) {
  const [code, setCode] = useState('')
  const verify = useMutation({ mutationFn: () => apiRequest<AuthResponse>('/api/auth/verify-email', { method: 'POST', body: { challenge: pending.challenge, code }, token: null }), onSuccess: onVerified })
  return <AuthShell title="Check your email" body={`Enter the 8-digit code sent to ${pending.email}. It expires in 15 minutes.`}>
    <form className="grid gap-4" onSubmit={event => { event.preventDefault(); verify.mutate() }}>
      <CodeInput label="Verification code" code={code} onChange={setCode} />
      {(verify.error || resendError) ? <p role="alert" className="text-sm text-destructive">{authError(verify.error || resendError)}</p> : null}
      <Button type="submit" disabled={code.length !== 8 || verify.isPending}>{verify.isPending ? 'Verifying…' : action}</Button>
      <ResendButton resend={resend} resending={resending} />
      <Button type="button" variant="link" onClick={back}>Use a different email</Button>
    </form>
  </AuthShell>
}

function CodeInput({ label, code, onChange }: { label: string; code: string; onChange: (code: string) => void }) {
  return <>
    <Label htmlFor="verification-code">{label}</Label>
    <Input id="verification-code" autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{8}" maxLength={8} value={code} onChange={event => onChange(event.target.value.replace(/\D/g, ''))} aria-describedby="auth-note" className="h-12 border border-border bg-background text-center text-xl tracking-[0.35em]" />
  </>
}

/** Give it a new key when a code is sent, to start the minute again. */
function ResendButton({ resend, resending }: { resend: () => void; resending: boolean }) {
  const [remaining, setRemaining] = useState(60)
  useEffect(() => { const timer = setInterval(() => setRemaining(value => Math.max(0, value - 1)), 1000); return () => clearInterval(timer) }, [])
  return <Button type="button" variant="ghost" disabled={remaining > 0 || resending} onClick={resend}>{resending ? 'Sending…' : remaining > 0 ? `Resend code in ${remaining}s` : 'Resend code'}</Button>
}

function ResetPassword({ initialEmail, back, onReset }: { initialEmail: string; back: () => void; onReset: (data: AuthResponse) => Promise<void> }) {
  const [email, setEmail] = useState(initialEmail), [code, setCode] = useState(''), [password, setPassword] = useState('')
  const [entering, setEntering] = useState(false), [problem, setProblem] = useState<string | null>(null), [resent, setResent] = useState(false)
  const passwordInput = useRef<HTMLInputElement>(null)
  // The page keeps one challenge, so sending again replaces its own code.
  const [sent, setSent] = useState({ challenge: undefined as string | undefined, times: 0 })
  const send = useMutation({ mutationFn: () => requestPasswordReset(email.trim(), sent.challenge), onSuccess: ({ challenge }) => { setSent({ challenge, times: sent.times + 1 }); setCode(''); setEntering(true) } })
  // Never keep a password in the mutation cache.
  const reset = useMutation({ gcTime: 0, mutationFn: () => resetPassword({ email: email.trim(), challenge: sent.challenge!, code, password }), onSuccess: onReset })
  const error = problem ?? (reset.error || send.error ? authError(reset.error || send.error) : null)
  const alert = error ? <p id="reset-problem" role="alert" className="min-w-0 break-words text-sm text-destructive">{error}</p> : null

  if (!entering) return <AuthShell title="Reset your password" body="Enter your email and we’ll send you a code.">
    <form className="grid gap-4" noValidate onSubmit={event => {
      event.preventDefault()
      const valid = z.email().safeParse(email.trim()).success
      setProblem(valid ? null : 'Enter a valid email address.')
      if (valid) send.mutate()
    }}>
      <Label htmlFor="reset-email">Email</Label>
      <Input id="reset-email" autoFocus type="email" autoComplete="username" value={email} onChange={event => { setEmail(event.target.value); setProblem(null) }} aria-invalid={problem ? true : undefined} aria-describedby={error ? 'reset-problem' : 'auth-note'} className="h-11 border border-border bg-background/70 text-base" />
      {alert}
      <Button type="submit" className="h-11" disabled={send.isPending}>{send.isPending ? 'Sending…' : 'Send code'}</Button>
      <Button type="button" variant="link" onClick={back}>Back to login</Button>
    </form>
  </AuthShell>

  return <AuthShell title="Check your email" body="If that email has a Wadi account, we’ve sent a code. It expires in 15 minutes.">
    <form className="grid gap-4" noValidate onSubmit={event => {
      event.preventDefault()
      const short = password.length < 8
      setProblem(short ? 'Password must be at least 8 characters.' : null)
      if (short) passwordInput.current?.focus()
      else reset.mutate()
    }}>
      {/* Shows a mistyped address, and tells password managers whose password this is. */}
      <div className="flex items-center gap-3">
        <Label htmlFor="reset-username">Email</Label>
        <Input id="reset-username" readOnly tabIndex={-1} type="email" autoComplete="username" value={email.trim()} className="h-6 border-0 bg-transparent p-0 text-sm text-ellipsis text-muted-foreground" />
      </div>
      {/* A new key focuses it again: the button that sent the code is disabled by then. */}
      <CodeInput key={`code-${sent.times}`} label="Reset code" code={code} onChange={setCode} />
      <Label htmlFor="reset-password">New password</Label>
      <Input ref={passwordInput} id="reset-password" type="password" autoComplete="new-password" maxLength={1024} value={password} onChange={event => { setPassword(event.target.value); setProblem(null) }} aria-invalid={problem ? true : undefined} aria-describedby={problem ? 'reset-problem' : 'reset-effect'} className="h-11 border border-border bg-background/70 text-base" />
      <p id="reset-effect" className="text-sm text-muted-foreground">At least 8 characters. Your other devices and connected apps will be signed out.</p>
      {alert}
      <Button type="submit" className="h-11" disabled={code.length !== 8 || reset.isPending}>{reset.isPending ? 'Saving…' : 'Set new password'}</Button>
      <ResendButton key={`resend-${sent.times}`} resend={() => { setProblem(null); reset.reset(); send.mutate(undefined, { onSuccess: () => setResent(true) }) }} resending={send.isPending} />
      {resent ? <p role="status" className="text-center text-sm text-muted-foreground">If that email has a Wadi account, we’ve sent a new code.</p> : null}
      <Button type="button" variant="link" onClick={() => { setEntering(false); setResent(false); setProblem(null); reset.reset(); send.reset() }}>Use a different email</Button>
    </form>
  </AuthShell>
}

function authError(error: unknown) {
  if (error instanceof ApiError && error.status === 401) {
    return 'Email or password is incorrect.'
  }

  if (error instanceof Error) {
    return error.message
  }

  return 'Unable to continue.'
}

export function AuthPage(props: AuthPageProps) {
  return desktopBridge() ? <DesktopLogin /> : <WebAuthPage {...props} />
}
export function AuthShell({ title, body, children, showLogo = true }: { title: string; body: string; children: ReactNode; showLogo?: boolean }) {
  return <main className={cn('auth-screen grid min-h-dvh content-center justify-items-center px-5 py-12', authBackground)}>
    <section className="grid grid-cols-1 min-w-0 w-full max-w-[420px] gap-5 rounded-2xl border border-border bg-card/60 p-7 shadow-2xl sm:p-9">
      <div className="mb-2 grid gap-3 text-left">
        {showLogo && <img src="/favicon.svg" alt="Wadi" className="mb-3 size-14" />}
        <h1 className="m-0 text-[28px] font-medium leading-tight tracking-tight [overflow-wrap:anywhere]">{title}</h1>
        <p id="auth-note" className="text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{body}</p>
      </div>
      {children}
    </section>
  </main>
}
function DesktopLogin() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const attempt = useRef(0)
  const connect = async () => {
    const current = ++attempt.current
    setBusy(true); setError('')
    try { if (await desktopBridge()?.signIn()) { clearLastVisit(); useAppStore.getState().setToken('desktop-session') } }
    catch { if (current === attempt.current) setError('Could not finish signing in. Please try again to open a fresh connection in your browser.') }
    finally { if (current === attempt.current) setBusy(false) }
  }
  return <AuthShell title="Welcome to Wadi" body="Your films, shows, and saved moments. Sign in through your browser to bring them here.">
    {busy ? <div className="grid gap-3">
      <Button className="h-11 w-full rounded-lg" disabled>Waiting for connection…</Button>
      <Button variant="ghost" size="sm" className="justify-self-center text-muted-foreground" onClick={() => void connect()}>Restart sign-in</Button>
    </div> : <Button className="h-11 w-full rounded-lg" onClick={() => void connect()}>{error ? 'Try again' : 'Sign in with Wadi'}<ArrowRight aria-hidden="true" /></Button>}
    {busy && <p role="status" className="text-sm text-muted-foreground">Waiting for your browser. If the connection expired or the tab closed, choose Restart sign-in.</p>}
    {error && <p role="alert" className="min-w-0 break-words text-sm text-destructive">{error}</p>}
  </AuthShell>
}
