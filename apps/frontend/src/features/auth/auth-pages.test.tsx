import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthPage } from './auth-pages'

type Answer = { status?: number; body: unknown }
const answers: Record<string, Answer> = {}, calls: { path: string; body: unknown }[] = [], onModeChange = vi.fn()
const invalid = { status: 400, body: { error: 'You need a working invite to join. Ask for a new link.', code: 'INVITE_INVALID' } }
const wrongEmail = { status: 400, body: { error: 'This invite is for a different email. Use the one that was invited.', code: 'INVITE_EMAIL' } }
const pending = { status: 202, body: { verification_required: true, challenge: 'c'.repeat(43), email: 'priya@example.com' } }

beforeEach(() => {
  calls.length = 0; onModeChange.mockClear(); for (const key of Object.keys(answers)) delete answers[key]
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ path: url, body: init.body ? JSON.parse(String(init.body)) : undefined })
    const { status = 200, body } = answers[url] ?? { status: 500, body: null }
    return { ok: status < 400, status, text: async () => JSON.stringify(body) }
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const show = (props: Partial<Parameters<typeof AuthPage>[0]> = {}) => render(<QueryClientProvider client={new QueryClient()}><AuthPage mode="register" onModeChange={onModeChange} {...props} /></QueryClientProvider>)
async function fillIn(email = 'priya@example.com') {
  await userEvent.type(await screen.findByLabelText('Email'), email)
  await userEvent.type(screen.getByLabelText('Password'), 'long-password')
  await userEvent.type(screen.getByLabelText('Repeat password'), 'long-password')
}

it('signs in without asking about invites', async () => {
  answers['/api/auth/login'] = { status: 401, body: { error: 'Invalid email or password' } }
  show({ mode: 'login' })
  await userEvent.type(screen.getByLabelText('Email'), 'sam@example.com')
  await userEvent.type(screen.getByLabelText('Password'), 'long-password')
  await userEvent.click(screen.getByRole('button', { name: 'Login' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect.')
  expect(calls.map(call => call.path)).toEqual(['/api/auth/login'])
})

it.each([['open for a first account', { body: { invite_required: false } }], ['unreadable', { status: 500, body: null }]])('registers as before when the sign-up rules are %s', async (_, rules) => {
  answers['/api/auth/signup'] = rules; answers['/api/auth/register'] = pending
  show(); await fillIn()
  expect(screen.queryByLabelText('Invite link or code')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Register' }))
  expect(await screen.findByRole('button', { name: 'Verify email' })).toBeInTheDocument()
  expect(calls.at(-1)).toEqual({ path: '/api/auth/register', body: { email: 'priya@example.com', password: 'long-password' } })
})

it('asks for a code on the normal page and puts a refusal beside it', async () => {
  answers['/api/auth/signup'] = { body: { invite_required: true } }; answers['/api/auth/register'] = invalid
  show(); await fillIn()
  const field = screen.getByLabelText('Invite link or code'), send = screen.getByRole('button', { name: 'Register' })
  expect(field).toHaveAccessibleDescription('You need an invite to join Wadi.')
  await userEvent.click(send)
  expect(field).toHaveAccessibleDescription('Enter your invite link or code.')
  expect(calls).toHaveLength(1)
  await userEvent.type(field, ' https://watchwadi.com/invite/K7QF ')
  await userEvent.click(send)
  await waitFor(() => expect(field).toHaveAccessibleDescription(invalid.body.error))
  expect(field).toBeInvalid(); expect(screen.getAllByRole('alert')).toHaveLength(1)
  expect(calls.at(-1)?.body).toMatchObject({ invite: 'https://watchwadi.com/invite/K7QF' })
  answers['/api/auth/register'] = pending
  await userEvent.type(field, '2M9X')
  expect(field).toBeValid()
  await userEvent.click(send)
  expect(await screen.findByRole('button', { name: 'Join Wadi' })).toBeDisabled()
})

it('opens an invite link with the name and code applied, and explains a wrong email', async () => {
  answers['/api/auth/invite'] = { body: { invited_by: 'Sam' } }; answers['/api/auth/register'] = wrongEmail
  show({ inviteCode: 'K7QF-2M9X' })
  expect(await screen.findByRole('heading', { name: 'Sam invited you to Wadi' })).toBeInTheDocument()
  expect(calls).toEqual([{ path: '/api/auth/invite', body: { code: 'K7QF-2M9X' } }])
  expect(screen.queryByLabelText('Invite link or code')).not.toBeInTheDocument()
  await fillIn('someone@example.net')
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
  const email = screen.getByLabelText('Email')
  await waitFor(() => expect(email).toHaveAccessibleDescription('This invite is for a different email. Use the one Sam invited.'))
  expect(email).toBeInvalid()
  answers['/api/auth/register'] = pending
  await userEvent.clear(email); expect(email).toBeValid()
  await userEvent.type(email, 'priya@example.com')
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await userEvent.type(await screen.findByLabelText('Verification code'), '48152093')
  answers['/api/auth/verify-email'] = invalid
  await userEvent.click(screen.getByRole('button', { name: 'Join Wadi' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(invalid.body.error)
  expect(calls.at(-2)?.body).toMatchObject({ invite: 'K7QF-2M9X' })
})

it('says when no name can be shown', async () => {
  answers['/api/auth/invite'] = { body: { invited_by: null } }
  show({ inviteCode: 'K7QF' })
  expect(await screen.findByRole('heading', { name: 'You’re invited to Wadi' })).toBeInTheDocument()
})

it('offers another invite when a link has stopped working', async () => {
  answers['/api/auth/invite'] = invalid
  show({ inviteCode: 'K7QF' })
  expect(await screen.findByRole('heading', { name: 'This invite isn’t working' })).toBeInTheDocument()
  expect(screen.queryByLabelText('Email')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Go to sign up' }))
  expect(onModeChange).toHaveBeenLastCalledWith('register')
  await userEvent.click(screen.getByRole('button', { name: 'Already have an account? Login' }))
  expect(onModeChange).toHaveBeenLastCalledWith('login')
})

it('retries a link that could not be checked', async () => {
  show({ inviteCode: 'K7QF' })
  answers['/api/auth/invite'] = { body: { invited_by: 'Sam' } }
  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('heading', { name: 'Sam invited you to Wadi' })).toBeInTheDocument()
})
