import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'

import { clearLastVisit } from '@/api/last-visit'
import { login, register, requestPasswordReset, resetPassword, signupRules, verifyEmail } from '@/api/queries'
import { ApiError } from '@/api/client'
import type { AuthResponse } from '@/api/types'
import { Input } from '@/components/ui/input'
import { PasswordInput } from '@/components/ui/password-input'
import { desktopBridge } from '@/lib/desktop'
import { zoomedQuery } from '@/lib/look'
import { newPassword, notALogin, offerToSave } from '@/lib/passwords'
import { useAppStore } from '@/store/app-store'
import { AuthButton, AuthShell } from './auth-shell'
import { CodeInput } from './code-input'

type AuthPageProps = { mode: 'login' | 'register'; onModeChange: (mode: 'login' | 'register') => void; /** From an invite link. */ inviteCode?: string }

export function AuthPage(props: AuthPageProps) {
  // Each has its own form, so nothing takes one for the other.
  return desktopBridge() ? <DesktopLogin /> : props.mode === 'login' ? <Account {...props} title="Log in" /> : <SignUp {...props} />
}

type FieldName = 'invite' | 'email' | 'password' | 'code'
/** Without a field it belongs to the whole form. */
type Problem = { field?: FieldName; text: string }
const WRONG_LOGIN = 'Wrong email or password', WRONG_CODE = 'Wrong or expired code', SHORT_PASSWORD = 'Use at least 8 characters'

function problemFrom(error: unknown, code?: string): Problem {
  if (!(error instanceof ApiError)) return { text: 'Something went wrong. Try again.' }
  if (error.code === 'INVITE_EMAIL') return { field: 'email', text: 'This invite is for a different email' }
  if (error.code === 'INVITE_INVALID') return { field: 'invite', text: 'This invite doesn’t work' }
  if (error.status === 401) return { field: 'password', text: WRONG_LOGIN }
  if (error.status === 409) return { field: 'email', text: 'This email already has an account' }
  if (error.status === 400 && code) return { field: 'code', text: WRONG_CODE }
  return { text: error.message }
}

const emailProblem = (email: string): Problem | null => z.email().safeParse(email).success ? null : { field: 'email', text: email ? 'Check this email' : 'Enter your email' }

/**
 * Sends one thing at a time and keeps what went wrong. A plain function rather than a mutation, so that
 * a password is never held anywhere but in the page.
 */
function useSend() {
  const [busy, setBusy] = useState<'form' | 'resend' | null>(null), [problem, setProblem] = useState<Problem | null>(null)
  const sending = useRef(false), refused = useRef('')
  const send = async (work: () => Promise<void>, how: 'resend' | { code?: string } = {}) => {
    const code = how === 'resend' ? undefined : how.code
    if (sending.current) return
    // Each wrong code uses up a try, so the same one is never sent twice.
    if (code && code === refused.current) return setProblem({ field: 'code', text: WRONG_CODE })
    sending.current = true; setBusy(how === 'resend' ? how : 'form'); setProblem(null)
    try { await work() } catch (error) {
      const next = problemFrom(error, code)
      if (code && next.field === 'code') refused.current = code
      setProblem(next)
    } finally { sending.current = false; setBusy(null) }
  }
  return { busy, problem, setProblem, send }
}

/** Kept while moving between the pages here, and forgotten once signed in. */
const useEmail = () => [useAppStore(state => state.signInEmail), useAppStore(state => state.setSignInEmail)] as const

function useSignIn() {
  const queryClient = useQueryClient(), { setToken, setActiveProfileId } = useAppStore.getState()
  return (data: AuthResponse, email: string, password: string) => {
    offerToSave(email, password)
    queryClient.clear()
    setToken(data.token)
    setActiveProfileId(null)
  }
}

type AuthFormProps = {
  id: string; title: string; action: string; busy: boolean; problem: Problem | null; /** What can be corrected now. */ fields: FieldName[]
  onSubmit: () => void; children: ReactNode; after: ReactNode; legal: 'links' | 'agree'
  /** Where the code went, and when. */
  sent?: { email: string; at: number; onChange: () => void }
}

/**
 * One real form for a whole flow. The email and password stay in it while a code is asked for, because
 * sending the code is what tells a password manager that they work.
 */
function AuthForm({ id, title, action, busy, problem, fields, onSubmit, children, after, legal, sent }: AuthFormProps) {
  const form = useRef<HTMLFormElement>(null), sentAt = sent?.at
  useEffect(() => {
    // On a phone the keyboard would cover a page nobody has read yet.
    if (!sentAt && !window.matchMedia?.(zoomedQuery('(min-width: 801px)')).matches) return
    const inputs = [...form.current?.querySelectorAll<HTMLInputElement>('input:not([tabindex="-1"])') ?? []], first = inputs.find(input => !input.value) ?? inputs[0]
    first?.focus()
  }, [sentAt])
  useEffect(() => { if (problem) form.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus() }, [problem])
  return <AuthShell title={title} legal={sent ? undefined : legal}>
    {sent ? <p className="auth-sent"><span>{sent.email}</span><button type="button" disabled={busy} onClick={sent.onChange}>Change</button></p> : null}
    {/* Always a POST: a password must never end up in an address. */}
    <form ref={form} id={id} name={id} method="post" noValidate onSubmit={event => { event.preventDefault(); onSubmit() }}>
      {children}
      {problem && !(problem.field && fields.includes(problem.field)) ? <p role="alert" className="auth-problem">{problem.text}</p> : null}
      <AuthButton type="submit" busy={busy}>{action}</AuthButton>
    </form>
    {after}
  </AuthShell>
}

type FieldProps = Omit<React.ComponentProps<'input'>, 'onChange' | 'ref'> & { id: string; label: string; value: string; onChange: (value: string) => void; problem?: string; busy?: boolean; aside?: ReactNode; /** Only for password managers from here on. */ kept?: boolean }

function Field({ id, label, onChange, problem: given, busy, aside, kept = false, type, ...props }: FieldProps) {
  const problem = kept ? undefined : given
  const input = {
    ...props, id, className: 'auth-input', tabIndex: kept ? -1 : undefined,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => { if (!kept) onChange(event.target.value) },
    'aria-invalid': problem ? true : undefined, 'aria-describedby': problem ? `${id}-problem` : undefined,
  }
  return <div className={kept ? 'sr-only' : 'auth-field'} aria-hidden={kept || undefined}>
    <label htmlFor={id}>{label}</label>
    {type === 'password' ? <PasswordInput {...input} masked={kept || busy} /> : <Input {...input} type={type} />}
    {/* After the field for the keyboard, beside the label for the eye. */}
    {aside}
    {problem ? <p id={`${id}-problem`} role="alert" className="auth-problem">{problem}</p> : null}
  </div>
}

const emailField = { label: 'Email', type: 'email', name: 'username', autoComplete: 'username', autoCapitalize: 'none', spellCheck: false }

function SignUp({ onModeChange, inviteCode }: AuthPageProps) {
  const rules = useQuery({ queryKey: ['signup-rules', inviteCode], queryFn: ({ signal }) => signupRules(inviteCode, signal), retry: false, staleTime: Infinity })
  if (rules.isPending) return <AuthShell title={inviteCode ? '' : 'Create account'} legal="agree"><Loading fields={inviteCode ? 2 : 3} /></AuthShell>
  if (inviteCode && rules.error) {
    const stopped = rules.error instanceof ApiError && rules.error.code === 'INVITE_INVALID'
    return <AuthShell title={stopped ? 'This invite doesn’t work' : 'Couldn’t open this invite'} legal="links">
      {stopped ? <AuthButton onClick={() => onModeChange('register')}>Use another invite</AuthButton> : <>
        {rules.isFetching ? null : <p role="alert" className="auth-problem">{rules.error.message}</p>}
        <AuthButton busy={rules.isFetching} onClick={() => void rules.refetch()}>Try again</AuthButton>
      </>}
      <button type="button" className="auth-link" onClick={() => onModeChange('login')}>I have an account</button>
    </AuthShell>
  }
  const { inviteRequired = false, invitedBy = null } = rules.data ?? {}
  return <Account mode="register" onModeChange={onModeChange} inviteCode={inviteCode} inviteRequired={inviteRequired} title={!inviteCode ? 'Create account' : invitedBy ? `${invitedBy} invited you` : 'You’re invited'} />
}

/** As tall as the form it makes room for. */
function Loading({ fields }: { fields: number }) {
  return <div role="status" aria-label="Loading" className="auth-loading">{Array.from({ length: fields }, (_, index) => <span key={index} className="auth-field"><i /><b /></span>)}<b /></div>
}

/** Logging in and signing up: an email and a password, then the emailed code when there is one. */
function Account({ mode, title, onModeChange, inviteCode, inviteRequired }: AuthPageProps & { title: string; inviteRequired?: boolean }) {
  const joining = mode === 'register', id = joining ? 'sign-up' : 'log-in'
  const [email, setEmail] = useEmail(), [password, setPassword] = useState(''), [invite, setInvite] = useState(''), [code, setCode] = useState('')
  const [sent, setSent] = useState<{ challenge: string; email: string; at: number; typed: string } | null>(null), [entering, setEntering] = useState(false), [forgot, setForgot] = useState(false)
  // Also asked for when the server says so, in case the rules could not be read.
  const [refusedWithout, setRefusedWithout] = useState(false), askForInvite = joining && !inviteCode && (inviteRequired || refusedWithout)
  const { busy, problem, setProblem, send } = useSend(), signIn = useSignIn()
  if (forgot) return <ResetPassword onBack={() => setForgot(false)} />

  const address = email.trim(), typed = JSON.stringify([address, password, invite.trim()]), pending = entering ? sent : null, kept = pending !== null
  const at = (field: FieldName) => problem?.field === field ? problem.text : undefined
  const edit = (set: (value: string) => void) => (value: string) => { set(value); setProblem(null) }
  const enter = async () => {
    const data = await (joining ? register(address, password, inviteCode ?? (invite.trim() || undefined)) : login(address, password)).catch(error => {
      if (error instanceof ApiError && error.code === 'INVITE_INVALID') setRefusedWithout(true)
      throw error
    })
    if (!('verification_required' in data)) return signIn(data, address, password)
    // What was sent, in case it was edited meanwhile: this is the login a password manager saves.
    setEmail(address); setPassword(password); setCode(''); setSent({ ...data, at: Date.now(), typed }); setEntering(true)
  }
  const submit = () => {
    if (pending) {
      if (code.length < 8) return setProblem({ field: 'code', text: 'Enter the code' })
      return void send(async () => signIn(await verifyEmail(pending.challenge, code), address, password), { code })
    }
    const wrong: Problem | null = askForInvite && !invite.trim() ? { field: 'invite', text: 'Enter your invite code' } : emailProblem(address)
      // No account has a shorter one.
      ?? (password.length >= 8 ? null : { field: 'password', text: joining ? SHORT_PASSWORD : password ? WRONG_LOGIN : 'Enter your password' })
    if (wrong) setProblem(wrong)
    else if (sent?.typed === typed && justSent(sent.at)) { setProblem(null); setEntering(true) }
    else void send(enter)
  }

  return <AuthForm id={id} title={pending ? 'Check your email' : title} action={!joining ? 'Log in' : pending ? 'Join Wadi' : 'Create account'} legal={joining ? 'agree' : 'links'}
    busy={busy === 'form'} problem={problem} fields={pending ? ['code'] : askForInvite ? ['invite', 'email', 'password'] : ['email', 'password']} onSubmit={submit}
    sent={pending ? { email: pending.email, at: pending.at, onChange: () => { setEntering(false); setProblem(null) } } : undefined}
    after={pending ? <Resend sentAt={pending.at} busy={busy !== null} onResend={() => void send(enter, 'resend')} />
      : <button type="button" className="auth-link" onClick={() => onModeChange(joining ? 'login' : 'register')}>{joining ? 'I have an account' : 'Create account'}</button>}>
    {askForInvite && !pending ? <Field {...notALogin} id="invite" name="invite" label="Invite code" autoCapitalize="characters" spellCheck={false} value={invite} onChange={edit(setInvite)} problem={at('invite')} /> : null}
    <Field {...emailField} id={`${id}-email`} value={email} onChange={edit(setEmail)} problem={at('email')} kept={kept} />
    <Field {...joining ? newPassword : { autoComplete: 'current-password' }} id={`${id}-password`} name={joining ? 'new-password' : 'password'} type="password" label={joining ? 'Choose a password' : 'Password'}
      value={password} onChange={edit(setPassword)} problem={at('password')} busy={busy !== null} kept={kept}
      aside={joining || pending ? null : <button type="button" aria-label="Forgot password?" className="auth-aside" onClick={() => setForgot(true)}>Forgot?</button>} />
    {pending ? <CodeInput value={code} onChange={edit(setCode)} busy={busy !== null} problem={at('code')} /> : null}
  </AuthForm>
}

function ResetPassword({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useEmail(), [password, setPassword] = useState(''), [code, setCode] = useState('')
  // The page keeps one challenge, so sending again replaces its own code.
  const [sent, setSent] = useState<{ challenge: string; email: string; at: number } | null>(null), [entering, setEntering] = useState(false)
  const { busy, problem, setProblem, send } = useSend(), signIn = useSignIn()
  const address = email.trim(), at = (field: FieldName) => problem?.field === field ? problem.text : undefined
  const edit = (set: (value: string) => void) => (value: string) => { set(value); setProblem(null) }
  const sendCode = async () => {
    const { challenge } = await requestPasswordReset(address, sent?.challenge)
    setEmail(address); setSent({ challenge, email: address, at: Date.now() }); setCode(''); setEntering(true)
  }
  const submit = () => {
    if (!sent || !entering) {
      const wrong = emailProblem(address)
      if (wrong) setProblem(wrong)
      else if (sent?.email === address && justSent(sent.at)) { setProblem(null); setEntering(true) }
      else void send(sendCode)
    }
    else if (code.length < 8) setProblem({ field: 'code', text: 'Enter the code' })
    else if (password.length < 8) setProblem({ field: 'password', text: SHORT_PASSWORD })
    else void send(async () => signIn(await resetPassword({ email: address, challenge: sent.challenge, code, password }), address, password), { code })
  }
  return <AuthForm id="reset-password" title={entering ? 'New password' : 'Forgot password?'} action={entering ? 'Save and log in' : 'Send code'} legal="links"
    busy={busy === 'form'} problem={problem} fields={entering ? ['code', 'password'] : ['email']} onSubmit={submit}
    sent={sent && entering ? { email: address, at: sent.at, onChange: () => { setEntering(false); setProblem(null) } } : undefined}
    after={sent && entering ? <Resend sentAt={sent.at} busy={busy !== null} onResend={() => void send(sendCode, 'resend')} />
      : <button type="button" className="auth-link" onClick={onBack}>Log in</button>}>
    <Field {...emailField} id="reset-email" value={email} onChange={edit(setEmail)} problem={at('email')} kept={entering} />
    {entering ? <>
      <CodeInput value={code} onChange={edit(setCode)} busy={busy !== null} problem={at('code')} />
      <Field {...newPassword} id="reset-new-password" name="new-password" type="password" label="Choose a password" value={password} onChange={edit(setPassword)} problem={at('password')} busy={busy !== null} />
    </> : null}
  </AuthForm>
}

/** Another code can be asked for a minute after the last one. Until then the same details lead back to the code already sent. */
const RESEND_AFTER = 60_000, justSent = (at: number) => Date.now() - at < RESEND_AFTER

function Resend({ sentAt, busy, onResend }: { sentAt: number; busy: boolean; onResend: () => void }) {
  const [now, setNow] = useState(sentAt), [first] = useState(sentAt)
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer) }, [])
  const left = Math.min(60, Math.ceil((sentAt + RESEND_AFTER - now) / 1000))
  return <>
    {left > 0 ? <p className="auth-wait">New code in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</p>
      // Not disabled while it sends, which would drop the focus.
      : <button type="button" className="auth-link" aria-disabled={busy || undefined} onClick={onResend}>Send a new code</button>}
    <span role="status" className="sr-only">{sentAt === first ? '' : 'New code sent'}</span>
  </>
}

function DesktopLogin() {
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false), attempt = useRef(0)
  const connect = async () => {
    const current = ++attempt.current
    setBusy(true); setFailed(false)
    try { if (await desktopBridge()?.signIn()) { clearLastVisit(); useAppStore.getState().setToken('desktop-session') } }
    catch { if (current === attempt.current) setFailed(true) }
    finally { if (current === attempt.current) setBusy(false) }
  }
  return <AuthShell title="Log in" legal="links">
    {failed ? <p role="alert" className="auth-problem">Couldn’t log in. Try again.</p> : null}
    <AuthButton busy={busy} onClick={() => void connect()}>Continue in browser</AuthButton>
    {/* Keeps its place, so nothing moves when it is needed. */}
    <button type="button" className={busy ? 'auth-link' : 'auth-link invisible'} onClick={() => void connect()}>Start again</button>
    <span role="status" className="sr-only">{busy ? 'Waiting for your browser' : ''}</span>
  </AuthShell>
}
