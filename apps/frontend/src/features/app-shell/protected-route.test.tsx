import { QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useMemo } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/client'
import { openScope } from '@/api/query-scope'
import { useAppStore } from '@/store/app-store'
import { useDeviceStore } from '@/store/device-store'
import { ProtectedRoute } from './protected-route'

const api = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', async original => ({ ...await original<object>(), apiRequest: api }))
const { navigate, home } = vi.hoisted(() => ({ navigate: vi.fn(), home: { pathname: '/home' } }))
vi.mock('@tanstack/react-router', () => ({ useLocation: () => home, useNavigate: () => navigate }))

const profiles = (...ids: string[]) => ({ items: ids.map(id => ({ id, name: id, avatar_key: 'avatar-1', theme_color: null })) })
const mounts = vi.fn()
function Library() { useEffect(() => { mounts() }, []); return <p>Library of {useAppStore.getState().activeProfileId}</p> }
function App() {
  const profileId = useAppStore(state => state.activeProfileId), revision = useAppStore(state => state.authRevision)
  const { client } = useMemo(() => openScope(revision, profileId), [revision, profileId])
  return <QueryClientProvider key={`${revision}:${profileId}`} client={client}><ProtectedRoute>{() => <Library />}</ProtectedRoute></QueryClientProvider>
}
type Answer = unknown
function answer(answers: { me?: Answer; profiles?: Answer }) {
  api.mockImplementation((path: string, options?: { body?: { profile_id: string } }) => {
    if (path === '/api/profiles/select') return Promise.resolve({ active_profile_id: options?.body?.profile_id })
    const value = path === '/api/auth/me' ? answers.me : answers.profiles
    return value instanceof Error ? Promise.reject(value) : value instanceof Promise ? value : Promise.resolve(value)
  })
}
const selected = () => api.mock.calls.filter(([path]) => path === '/api/profiles/select')
const never = new Promise(() => {})
const me = (active_profile_id: string) => ({ id: 'user', email: 'viewer@example.com', active_profile_id })

beforeEach(() => {
  api.mockReset(); mounts.mockReset(); localStorage.clear(); sessionStorage.clear()
  useDeviceStore.setState({ askForProfile: false })
  useAppStore.getState().setToken('session'); useAppStore.getState().setActiveProfileId(null)
})

it('opens the app for a known profile before the account answers', () => {
  useAppStore.getState().setActiveProfileId('alice')
  answer({ me: never, profiles: never })
  render(<App />)
  expect(screen.getByText('Library of alice')).toBeInTheDocument()
})
it('moves the session to this device’s profile behind the app, without mounting it again', async () => {
  useAppStore.getState().setActiveProfileId('alice')
  answer({ me: me('bob'), profiles: profiles('alice', 'bob') })
  render(<App />)
  await waitFor(() => expect(selected()).toHaveLength(1))
  expect(selected()[0][1].body).toEqual({ profile_id: 'alice' })
  expect(screen.getByText('Library of alice')).toBeInTheDocument()
  expect(mounts).toHaveBeenCalledTimes(1)
})
it('asks who is watching when several profiles exist and none is remembered', async () => {
  answer({ me: me('alice'), profiles: profiles('alice', 'bob') })
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: /bob/ }))
  expect(await screen.findByText('Library of bob')).toBeInTheDocument()
})
it('always asks first on a device set to ask, and only once per session', async () => {
  useDeviceStore.setState({ askForProfile: true })
  useAppStore.getState().setActiveProfileId('alice')
  answer({ me: me('alice'), profiles: profiles('alice', 'bob') })
  const view = render(<App />)
  expect(screen.queryByText(/Library/)).not.toBeInTheDocument()
  await userEvent.click(await screen.findByRole('button', { name: /alice/ }))
  expect(await screen.findByText('Library of alice')).toBeInTheDocument()
  view.unmount(); render(<App />)
  expect(screen.getByText('Library of alice')).toBeInTheDocument()
})
it('opens an only profile without asking, and loads the account once', async () => {
  answer({ me: me('alice'), profiles: profiles('alice') })
  render(<App />)
  expect(await screen.findByText('Library of alice')).toBeInTheDocument()
  expect(api.mock.calls.map(([path]) => path).sort()).toEqual(['/api/auth/me', '/api/profiles'])
})
it('leaves a profile that was deleted elsewhere', async () => {
  useAppStore.getState().setActiveProfileId('gone')
  answer({ me: me('alice'), profiles: profiles('alice', 'bob') })
  render(<App />)
  expect(await screen.findByText('Who\'s watching?')).toBeInTheDocument()
  expect(screen.queryByText(/Library/)).not.toBeInTheDocument()
})
it('goes to sign-in as soon as the session is refused', async () => {
  useAppStore.getState().setActiveProfileId('alice')
  answer({ me: never, profiles: never })
  render(<App />)
  expect(navigate).not.toHaveBeenCalled()
  act(() => useAppStore.getState().setToken(null))
  expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: '/login', replace: true })
})
it('offers a retry when nothing is known and the server cannot be reached', async () => {
  answer({ me: new ApiError(503, null), profiles: new ApiError(503, null) })
  render(<App />)
  expect(await screen.findByRole('button', { name: 'Retry' }, { timeout: 4000 })).toBeInTheDocument()
})
it.each([['alice'], ['alice', 'bob']])('offers a retry when only the account cannot be loaded (%s %s)', async (...ids) => {
  answer({ me: new ApiError(503, null), profiles: profiles(...ids.filter(Boolean)) })
  render(<App />)
  const retry = await screen.findByRole('button', { name: 'Retry' }, { timeout: 4000 })
  answer({ me: me('alice'), profiles: profiles('alice') })
  await userEvent.click(retry)
  expect(await screen.findByText('Library of alice')).toBeInTheDocument()
})
it('keeps the page open, without mounting it again, when only the account cannot be loaded', async () => {
  useAppStore.getState().setActiveProfileId('alice')
  let sendProfiles: (value: unknown) => void = () => {}
  answer({ me: new ApiError(503, null), profiles: new Promise(resolve => { sendProfiles = resolve }) })
  render(<App />)
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
  expect(screen.getByText('Library of alice')).toBeInTheDocument()
  await act(async () => { sendProfiles(profiles('alice', 'bob')) })
  expect(screen.getByText('Library of alice')).toBeInTheDocument()
  expect(mounts).toHaveBeenCalledTimes(1)
})
it('keeps a known profile open when only the profiles cannot be loaded', async () => {
  useAppStore.getState().setActiveProfileId('alice')
  answer({ me: me('alice'), profiles: new ApiError(503, null) })
  render(<App />)
  await waitFor(() => expect(api.mock.calls.filter(([path]) => path === '/api/profiles')).toHaveLength(2), { timeout: 4000 })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
  expect(screen.getByText('Library of alice')).toBeInTheDocument()
  expect(mounts).toHaveBeenCalledTimes(1)
})
