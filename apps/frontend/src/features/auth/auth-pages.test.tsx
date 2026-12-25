import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { leaveApp } from '@/test/leave-app'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthPage } from './auth-pages'
import WadiApp from '@/wadi-app'
import { router } from '@/router'
import { useAppStore } from '@/store/app-store'

type Answer = { status?: number; body: unknown }
const answers: Record<string, Answer> = {}, calls: { path: string; body: unknown }[] = [], onModeChange = vi.fn()
const invalid = { status: 400, body: { error: 'You need a working invite to join. Ask for a new link.', code: 'INVITE_INVALID' } }
const wrongEmail = { status: 400, body: { error: 'This invite is for a different email. Use the one that was invited.', code: 'INVITE_EMAIL' } }
const session = { body: { token: 'fresh-token', user: { id: 'u', email: 'sam@example.com' }, active_profile_id: 'p' } }
const pending = { status: 202, body: { verification_required: true, challenge: 'c'.repeat(43), email: 'priya@example.com' } }

beforeEach(() => {
  calls.length = 0; onModeChange.mockClear(); for (const key of Object.keys(answers)) delete answers[key]
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ path: url, body: init.body ? JSON.parse(String(init.body)) : undefined })
    const { status = 200, body } = answers[url] ?? { status: 500, body: null }
    return { ok: status < 400, status, text: async () => JSON.stringify(body) }
  }))
})
afterEach(() => { leaveApp(); vi.unstubAllGlobals(); useAppStore.setState({ token: null, signInEmail: '' }); delete window.wadiDesktop })
let client = new QueryClient()
const show = (props: Partial<Parameters<typeof AuthPage>[0]> = {}) => { client = new QueryClient(); return render(<QueryClientProvider client={client}><AuthPage mode="register" onModeChange={onModeChange} {...props} /></QueryClientProvider>) }
const button = (name: string) => screen.getByRole('button', { name })
const paths = () => calls.map(call => call.path)
async function fillIn(email = 'priya@example.com', password = 'Choose a password') {
  await userEvent.type(await screen.findByLabelText('Email'), email)
  await userEvent.type(screen.getByLabelText(password), 'long-password')
}
/** What a password manager would find in the form at the moment it is sent. */
function watchSubmit() {
  const seen: { id: string; method: string; username?: string; password?: string }[] = []
  const listen = (event: Event) => {
    const form = event.target as HTMLFormElement, data = new FormData(form)
    seen.push({ id: form.id, method: form.method, username: data.get('username') as string, password: (data.get('new-password') ?? data.get('password')) as string })
  }
  document.addEventListener('submit', listen, true)
  return { seen, stop: () => document.removeEventListener('submit', listen, true) }
}

it('logs in with a form password managers can read, and says a wrong password beside it', async () => {
  answers['/api/auth/login'] = { status: 401, body: { error: 'Invalid email or password' } }
  show({ mode: 'login' })
  const email = screen.getByLabelText('Email'), password = screen.getByLabelText('Password')
  expect(email).toHaveAttribute('name', 'username'); expect(email).toHaveAttribute('autocomplete', 'username'); expect(email).toHaveAttribute('type', 'email')
  expect(password).toHaveAttribute('name', 'password'); expect(password).toHaveAttribute('autocomplete', 'current-password')
  await fillIn('sam@example.com', 'Password'); await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(password).toHaveAccessibleDescription('Wrong email or password'))
  expect(password).toBeInvalid(); expect(password).toHaveFocus(); expect(email).toHaveValue('sam@example.com'); expect(password).toHaveValue('long-password')
  expect(paths()).toEqual(['/api/auth/login']); expect(client.getMutationCache().getAll()).toHaveLength(0)
  await userEvent.type(password, '!'); expect(password).toBeValid(); expect(screen.queryByRole('alert')).toBeNull()
})

it('keeps what was typed after a wrong password in the whole app, and leaves the page once it is right', async () => {
  answers['/api/auth/login'] = { status: 401, body: { error: 'Invalid email or password' } }
  await act(() => router.navigate({ to: '/login' })); render(<WadiApp />)
  await screen.findByLabelText('Email'); await fillIn('sam@example.com', 'Password'); await userEvent.keyboard('{Enter}')
  expect(await screen.findByText('Wrong email or password')).toBeInTheDocument()
  expect(screen.getByLabelText('Email')).toHaveValue('sam@example.com'); expect(screen.getByLabelText('Password')).toHaveValue('long-password')
  await userEvent.click(button('Create account')); expect(await screen.findByLabelText('Choose a password')).toHaveValue('')
  expect(screen.getByLabelText('Email')).toHaveValue('sam@example.com')
  await userEvent.click(button('I have an account')); await userEvent.type(await screen.findByLabelText('Password'), 'long-password')
  answers['/api/auth/login'] = session
  await userEvent.click(button('Log in'))
  await waitFor(() => expect(router.state.location.pathname).toBe('/home'))
  expect(document.querySelector('form#log-in')).toBeNull(); expect(useAppStore.getState().signInEmail).toBe('')
})

it('checks what was typed before asking the server', async () => {
  show({ mode: 'login' })
  await userEvent.click(button('Log in'))
  expect(screen.getByLabelText('Email')).toHaveAccessibleDescription('Enter your email'); expect(screen.getByLabelText('Email')).toHaveFocus()
  await userEvent.type(screen.getByLabelText('Email'), 'sam'); await userEvent.keyboard('{Enter}')
  expect(screen.getByLabelText('Email')).toHaveAccessibleDescription('Check this email')
  await userEvent.type(screen.getByLabelText('Email'), '@example.com'); await userEvent.keyboard('{Enter}')
  expect(screen.getByLabelText('Password')).toHaveAccessibleDescription('Enter your password'); expect(screen.getByLabelText('Password')).toHaveFocus()
  expect(calls).toHaveLength(0)
})

it('sends once however often it is asked, and keeps the button’s name meanwhile', async () => {
  let answer = () => {}
  vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => { answer = () => resolve({ ok: false, status: 429, text: async () => JSON.stringify({ error: 'Too many sign-in attempts. Try again in 9 seconds.' }) }) })))
  show({ mode: 'login' }); await fillIn('sam@example.com', 'Password')
  await userEvent.dblClick(button('Log in')); await userEvent.keyboard('{Enter}')
  expect(fetch).toHaveBeenCalledTimes(1); expect(button('Log in')).toHaveAttribute('aria-disabled', 'true')
  await act(async () => answer())
  expect(screen.getByRole('alert')).toHaveTextContent('Try again in 9 seconds.'); expect(button('Log in')).not.toHaveAttribute('aria-disabled')
})

it('shows and hides the password without sending the form or moving the caret', async () => {
  show({ mode: 'login' }); await fillIn('sam@example.com', 'Password')
  const password = screen.getByLabelText<HTMLInputElement>('Password'), eye = button('Show password')
  password.setSelectionRange(4, 4)
  expect(eye).toHaveAttribute('aria-pressed', 'false')
  await userEvent.click(eye)
  expect(password).toHaveAttribute('type', 'text'); expect(eye).toHaveAttribute('aria-pressed', 'true')
  expect(password).toHaveFocus(); await waitFor(() => expect(password.selectionStart).toBe(4)); expect(calls).toHaveLength(0)
  await userEvent.click(eye); expect(password).toHaveAttribute('type', 'password')
})

it.each([['open for a first account', { body: { invite_required: false } }], ['unreadable', { status: 500, body: null }]])('signs up without an invite when the rules are %s', async (_, rules) => {
  answers['/api/auth/signup'] = rules; answers['/api/auth/register'] = pending
  show(); await fillIn()
  expect(screen.queryByLabelText('Invite code')).not.toBeInTheDocument()
  expect(screen.getByRole('contentinfo')).toHaveTextContent('By signing up, you agree to the Terms')
  await userEvent.click(button('Create account'))
  expect(await screen.findByRole('button', { name: 'Join Wadi' })).toBeInTheDocument()
  expect(calls.at(-1)).toEqual({ path: '/api/auth/register', body: { email: 'priya@example.com', password: 'long-password' } })
})

it('asks for an invite the server wants, even when the rules could not be read', async () => {
  answers['/api/auth/signup'] = { status: 500, body: null }; answers['/api/auth/register'] = invalid
  show(); await fillIn(); await userEvent.keyboard('{Enter}')
  expect(await screen.findByLabelText('Invite code')).toHaveAccessibleDescription('This invite doesn’t work')
})

it('asks for a code on the normal page and puts a refusal beside it', async () => {
  answers['/api/auth/signup'] = { body: { invite_required: true } }; answers['/api/auth/register'] = invalid
  show(); await fillIn()
  const field = screen.getByLabelText('Invite code')
  expect(field).toHaveAttribute('autocomplete', 'off'); expect(field).toHaveAttribute('data-1p-ignore')
  await userEvent.click(button('Create account'))
  expect(field).toHaveAccessibleDescription('Enter your invite code'); expect(field).toHaveFocus(); expect(calls).toHaveLength(1)
  await userEvent.type(field, ' https://watchwadi.com/invite/K7QF {Enter}')
  await waitFor(() => expect(field).toHaveAccessibleDescription('This invite doesn’t work'))
  expect(field).toBeInvalid(); expect(screen.getAllByRole('alert')).toHaveLength(1)
  expect(calls.at(-1)?.body).toMatchObject({ invite: 'https://watchwadi.com/invite/K7QF' })
  answers['/api/auth/register'] = pending
  await userEvent.type(field, '2M9X'); expect(field).toBeValid()
  await userEvent.click(button('Create account'))
  expect(await screen.findByRole('button', { name: 'Join Wadi' })).toBeInTheDocument()
})

it('explains a wrong email on an invite, then keeps the login in the form that sends the code', async () => {
  answers['/api/auth/invite'] = { body: { invited_by: 'Sam' } }; answers['/api/auth/register'] = wrongEmail
  show({ inviteCode: 'K7QF-2M9X' })
  expect(await screen.findByRole('heading', { name: 'Sam invited you' })).toBeInTheDocument()
  expect(calls).toEqual([{ path: '/api/auth/invite', body: { code: 'K7QF-2M9X' } }])
  await fillIn('someone@example.net'); await userEvent.click(button('Create account'))
  const email = screen.getByLabelText<HTMLInputElement>('Email'), password = screen.getByLabelText<HTMLInputElement>('Choose a password')
  expect(password).toHaveAttribute('name', 'new-password'); expect(password).toHaveAttribute('autocomplete', 'new-password'); expect(password).toHaveAttribute('minlength', '8')
  await waitFor(() => expect(email).toHaveAccessibleDescription('This invite is for a different email')); expect(email).toHaveFocus()
  answers['/api/auth/register'] = pending
  await userEvent.clear(email); expect(email).toBeValid(); await userEvent.type(email, 'priya@example.com'); await userEvent.click(button('Create account'))

  const code = await screen.findByLabelText('8-digit code'), watch = watchSubmit()
  expect(code).toHaveFocus(); expect(code).toHaveAttribute('autocomplete', 'one-time-code'); expect(code).toHaveAttribute('inputmode', 'numeric')
  // The same two fields, only out of the way of people and screen readers.
  expect(screen.getByLabelText('Email')).toBe(email); expect(password.form).toBe((code as HTMLInputElement).form)
  for (const kept of [email, password]) { expect(kept).toHaveAttribute('tabindex', '-1'); expect(kept.closest('[aria-hidden="true"]')).not.toBeNull() }
  expect(screen.queryByRole('textbox', { name: 'Email' })).toBeNull(); expect(screen.queryByRole('button', { name: 'Show password' })).toBeNull()
  fireEvent.change(password, { target: { value: 'something-else' } }); expect(password).toHaveValue('long-password')

  answers['/api/auth/verify-email'] = { status: 400, body: { error: 'That code is invalid or expired.' } }
  await userEvent.click(code); await userEvent.paste('4815-2093')
  await waitFor(() => expect(code).toHaveAccessibleDescription('Wrong or expired code'))
  expect(watch.seen).toEqual([{ id: 'sign-up', method: 'post', username: 'priya@example.com', password: 'long-password' }])
  // The same code again only repeats the answer.
  await userEvent.click(button('Join Wadi')); await userEvent.type(code, '{Backspace}'); expect(code).toHaveValue('4815209'); await userEvent.type(code, '3')
  expect(code).toHaveAccessibleDescription('Wrong or expired code'); expect(paths().filter(path => path === '/api/auth/verify-email')).toHaveLength(1)

  const store = vi.fn(async () => { throw new Error('refused') })
  vi.stubGlobal('PasswordCredential', class { constructor(public data: object) {} }); vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { credentials: { store } }))
  answers['/api/auth/verify-email'] = session
  await userEvent.type(code, '77778888'); watch.stop()
  await waitFor(() => expect(useAppStore.getState().token).toBe('fresh-token'))
  expect(calls.at(-1)).toEqual({ path: '/api/auth/verify-email', body: { challenge: 'c'.repeat(43), code: '77778888' } })
  expect(store).toHaveBeenCalledExactlyOnceWith({ data: { id: 'priya@example.com', password: 'long-password' } })
  expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state, location.href])).not.toContain('long-password')
  expect(client.getMutationCache().getAll()).toHaveLength(0)
})

it('shows an invite that ends at the last moment, and goes back to change the email', async () => {
  answers['/api/auth/invite'] = { body: { invited_by: null } }; answers['/api/auth/register'] = pending; answers['/api/auth/verify-email'] = invalid
  show({ inviteCode: 'K7QF' })
  expect(await screen.findByRole('heading', { name: 'You’re invited' })).toBeInTheDocument()
  await fillIn(); await userEvent.keyboard('{Enter}')
  await userEvent.type(await screen.findByLabelText('8-digit code'), '48152093')
  expect(await screen.findByRole('alert')).toHaveTextContent('This invite doesn’t work')
  await userEvent.click(button('Change'))
  expect(screen.getByRole('textbox', { name: 'Email' })).toHaveValue('priya@example.com'); expect(screen.getByLabelText('Choose a password')).toHaveValue('long-password')
})

it('offers another invite when a link has stopped working', async () => {
  answers['/api/auth/invite'] = invalid
  show({ inviteCode: 'K7QF' })
  expect(await screen.findByRole('heading', { name: 'This invite doesn’t work' })).toBeInTheDocument()
  expect(screen.queryByLabelText('Email')).not.toBeInTheDocument()
  await userEvent.click(button('Use another invite')); expect(onModeChange).toHaveBeenLastCalledWith('register')
  await userEvent.click(button('I have an account')); expect(onModeChange).toHaveBeenLastCalledWith('login')
})

it('retries a link that could not be checked', async () => {
  show({ inviteCode: 'K7QF' })
  expect(await screen.findByRole('heading', { name: 'Couldn’t open this invite' })).toBeInTheDocument()
  answers['/api/auth/invite'] = { body: { invited_by: 'Sam' } }
  await userEvent.click(button('Try again'))
  expect(await screen.findByRole('heading', { name: 'Sam invited you' })).toBeInTheDocument()
})

it('finishes an unconfirmed account from the login page', async () => {
  answers['/api/auth/login'] = pending; answers['/api/auth/verify-email'] = session
  show({ mode: 'login' }); await fillIn('priya@example.com', 'Password'); await userEvent.keyboard('{Enter}')
  await userEvent.type(await screen.findByLabelText('8-digit code'), '48152093')
  await waitFor(() => expect(useAppStore.getState().token).toBe('fresh-token'))
})

const forgot = async (email = 'sam@example.com') => {
  show({ mode: 'login' })
  if (email) await userEvent.type(screen.getByLabelText('Email'), email)
  await userEvent.click(button('Forgot password?'))
}
const challenge = 'c'.repeat(43)

it('resets a forgotten password with a code and signs in', async () => {
  answers['/api/auth/password-reset'] = { status: 202, body: { challenge } }
  answers['/api/auth/password-reset/confirm'] = { status: 400, body: { error: 'That code is invalid or expired. Request a new code if needed.' } }
  await forgot()
  const email = screen.getByLabelText<HTMLInputElement>('Email')
  expect(email).toHaveValue('sam@example.com'); expect(email).toHaveAttribute('autocomplete', 'username')
  await userEvent.type(email, '{Enter}')
  const code = await screen.findByLabelText('8-digit code'), password = screen.getByLabelText<HTMLInputElement>('Choose a password')
  expect(calls).toEqual([{ path: '/api/auth/password-reset', body: { email: 'sam@example.com' } }])
  expect(code).toHaveFocus(); expect(screen.getByText('sam@example.com')).toBeInTheDocument()
  expect(password).toHaveAttribute('autocomplete', 'new-password'); expect(password.form).toBe(email.form); expect(screen.getByLabelText('Email')).toBe(email)
  await userEvent.type(code, '4815 2093'); expect(password).toHaveFocus()
  await userEvent.type(password, 'short{Enter}')
  expect(password).toBeInvalid(); expect(password).toHaveAccessibleDescription('Use at least 8 characters'); expect(calls).toHaveLength(1)
  await userEvent.type(password, '-but-longer{Enter}')
  await waitFor(() => expect(code).toHaveAccessibleDescription('Wrong or expired code')); expect(code).toHaveFocus()
  answers['/api/auth/password-reset/confirm'] = session
  const watch = watchSubmit()
  await userEvent.type(code, '11112222'); watch.stop()
  await waitFor(() => expect(useAppStore.getState().token).toBe('fresh-token'))
  expect(watch.seen).toEqual([{ id: 'reset-password', method: 'post', username: 'sam@example.com', password: 'short-but-longer' }])
  expect(calls.at(-1)).toEqual({ path: '/api/auth/password-reset/confirm', body: { email: 'sam@example.com', challenge, code: '11112222', password: 'short-but-longer' } })
})

it('checks the email first, shows a refusal and goes back to login', async () => {
  await forgot('')
  await userEvent.click(button('Send code'))
  expect(screen.getByLabelText('Email')).toHaveAccessibleDescription('Enter your email'); expect(calls).toHaveLength(0)
  answers['/api/auth/password-reset'] = { status: 429, body: { error: 'Too many password reset requests. Try again in 42 seconds.' } }
  await userEvent.type(screen.getByLabelText('Email'), 'sam@example.com{Enter}')
  expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 42 seconds.')
  await userEvent.click(button('Log in'))
  expect(screen.getByRole('heading', { name: 'Log in' })).toBeInTheDocument(); expect(screen.getByLabelText('Email')).toHaveValue('sam@example.com')
})

it('sends another code after a minute without losing the password, even if one try is refused', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    answers['/api/auth/password-reset'] = { status: 202, body: { challenge } }
    await forgot(); await userEvent.click(button('Send code'))
    await userEvent.type(await screen.findByLabelText('Choose a password'), 'long-password'); await userEvent.type(screen.getByLabelText('8-digit code'), '1234')
    expect(screen.getByText(/^New code in/)).toBeInTheDocument(); expect(screen.queryByRole('button', { name: 'Send a new code' })).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(61_000))
    answers['/api/auth/password-reset'] = { status: 429, body: { error: 'Too many password reset requests. Try again in 9 seconds.' } }
    await userEvent.click(button('Send a new code'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 9 seconds.')
    answers['/api/auth/password-reset'] = { status: 202, body: { challenge } }
    await userEvent.click(button('Send a new code'))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('New code sent'))
    expect(calls.at(-1)?.body).toEqual({ email: 'sam@example.com', challenge })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument(); expect(screen.getByText(/^New code in/)).toBeInTheDocument()
    expect(screen.getByLabelText('8-digit code')).toHaveValue(''); expect(screen.getByLabelText('8-digit code')).toHaveFocus(); expect(screen.getByLabelText('Choose a password')).toHaveValue('long-password')
  } finally { vi.useRealTimers() }
})

it('signs the desktop app in through the browser, and can start again', async () => {
  const signIn = vi.fn(() => new Promise<boolean>(() => {})), openPage = vi.fn(async () => {})
  window.wadiDesktop = { signIn, openPage } as unknown as typeof window.wadiDesktop
  show({ mode: 'login' })
  await userEvent.click(button('Continue in browser')); expect(screen.getByRole('status')).toHaveTextContent('Waiting for your browser')
  await userEvent.click(button('Continue in browser')); expect(signIn).toHaveBeenCalledTimes(1)
  signIn.mockRejectedValueOnce(new Error('closed')); await userEvent.click(button('Start again'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t log in. Try again.')
  await userEvent.click(screen.getByRole('link', { name: 'Terms' })); expect(openPage).toHaveBeenCalledWith('/terms')
})

it('goes back to the code already sent when nothing was changed, and keeps what was sent while waiting', async () => {
  answers['/api/auth/signup'] = { body: { invite_required: false } }; answers['/api/auth/register'] = pending
  let answer = () => {}
  const reply = fetch; vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => { if (url === '/api/auth/register') await new Promise<void>(resolve => { answer = resolve }); return reply(url, init) }))
  show(); await fillIn(); await userEvent.keyboard('{Enter}')
  await userEvent.type(screen.getByLabelText('Email'), 'x'); await act(async () => answer())
  await userEvent.type(await screen.findByLabelText('8-digit code'), '12')
  expect(screen.getByLabelText('Email')).toHaveValue('priya@example.com')
  await userEvent.click(button('Change')); await userEvent.click(button('Create account'))
  expect(screen.getByLabelText('8-digit code')).toHaveValue('12'); expect(paths().filter(path => path === '/api/auth/register')).toHaveLength(1)
  await userEvent.click(button('Change')); await userEvent.type(screen.getByLabelText('Choose a password'), '!'); await userEvent.click(button('Create account')); await act(async () => answer())
  await waitFor(() => expect(paths().filter(path => path === '/api/auth/register')).toHaveLength(2))
})

it('reads out the new title when the button that was pressed is gone', async () => {
  answers['/api/auth/invite'] = invalid
  show({ inviteCode: 'K7QF' })
  await waitFor(() => expect(screen.getByRole('heading', { name: 'This invite doesn’t work' })).toHaveFocus())
})
