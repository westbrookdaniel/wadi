import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'

import { currentClient } from '@/api/query-scope'
import { Controller } from '@/features/controller'
import { useAppStore } from '@/store/app-store'
import { discardThen } from '@/lib/unsaved'
import { fakeController } from '@/test/controller'
import { leaveApp } from '@/test/leave-app'

import { router } from './router'
import WadiApp from './wadi-app'

// The whole app, with a channel open in the editor. Every way out of it asks, but only when something would be lost.
configure({ asyncUtilTimeout: 5000 }); vi.setConfig({ testTimeout: 30_000 })
const request = vi.fn()
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => request(...args), ApiError: class extends Error {} }))

const now = Math.floor(Date.now() / 1000)
const channel = { id: 'c1', kind: 'own', number: 1, name: 'Slow Sundays', colour: 'blue', mode: 'going', order: 'shuffle', position: null, pending: null, items: [{ id: 7, video: null, start: now, end: now + 5000, media: { type: 'movie', id: 'ferry', name: 'Night Ferry' } }] }
const details = { ...channel, sources: [{ type: 'movie', id: 'ferry', name: 'Night Ferry' }], timeZone: 'UTC', slots: [] }
const answer = (path: string, options: { method?: string } = {}): unknown => {
  if (path === '/api/auth/me') return { id: 'user', email: 'viewer@example.test' }
  if (path === '/api/profiles') return { items: ['Robin', 'Ash'].map(name => ({ id: name.toLowerCase(), name, avatar_key: 'avatar-1', theme_color: null })) }
  if (path === '/api/channels/preview') return { now, pending: 0, slots: [], titles: [], items: channel.items }
  if (path === '/api/channels/mix') return { titles: [], total: 0, pending: 0, failed: false }
  if (path === '/api/channels/words') return { genres: [], countries: [], people: [], titles: [] }
  if (path === '/api/channels/c1') return options.method === 'PUT' ? channel : details
  if (path.startsWith('/api/channels')) return { now, ready: true, pending: 0, channels: [channel] }
  if (path.endsWith('/active-profile') || path.includes('/select')) return { active_profile_id: 'ash' }
  if (path.endsWith('/playback-settings')) return { settings: null }
  if (path.endsWith('/subtitle-style')) return { style: null }
  return { items: [], responses: [], channels: [] }
}
const at = (path: string) => waitFor(() => { expect(router.state.status).toBe('idle'); expect([window.location.pathname, router.state.location.pathname]).toEqual([path, path]) })
const place = () => router.history.location.state.__TSR_index
const name = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Channel name' })
const question = () => screen.findByRole('dialog', { name: 'Discard your changes?' })
const noQuestion = () => waitFor(() => expect(screen.queryByRole('dialog', { name: 'Discard your changes?' })).toBeNull())
const press = (label: string | RegExp) => fireEvent.click(screen.getByRole('button', { name: label }))
const closing = () => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented }
const type = (value: string) => fireEvent.change(name(), { target: { value } })

/** The guide, the editor over it, and a page after that to go forward to. */
async function edit(path = '/channels/edit/c1') {
  await act(() => router.navigate({ href: '/search' })); await act(() => router.navigate({ href: '/channels' })); router.history.flush()
  render(<><WadiApp /><Controller /></>)
  await act(() => router.navigate({ href: path })); await screen.findByRole('textbox', { name: 'Channel name' })
  await act(() => router.navigate({ href: '/watchlists' })); await at('/watchlists')
  act(() => window.history.back()); await at(path.split('?')[0]); await screen.findByRole('textbox', { name: 'Channel name' })
}
const openMenu = async (item: string) => { await userEvent.click(screen.getByRole('button', { name: 'Profile and settings' })); await userEvent.click(await screen.findByRole(item === 'Ash' ? 'menuitemcheckbox' : 'menuitem', { name: item })) }

beforeAll(() => Promise.all([import('@/features/channels/channels-area'), import('@/features/catalog/search-page'), import('@/features/watchlists/watchlists-page'), import('@/features/controller/engine-view')]))
beforeEach(() => {
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  request.mockReset().mockImplementation(async (path: string, options) => answer(path, options))
  useAppStore.getState().setToken('session'); useAppStore.getState().setActiveProfileId('robin')
})
afterEach(() => { vi.restoreAllMocks(); leaveApp(); localStorage.clear(); sessionStorage.clear(); useAppStore.getState().setToken(null) })

it.each<[string, () => unknown, string]>([
  ['its own arrow', () => press('Back to the guide'), '/channels'],
  ['the navigation', () => press('Home'), '/home'],
  ['Back', () => act(() => window.history.back()), '/channels'],
  ['Forward', () => act(() => window.history.forward()), '/watchlists'],
  ['two steps back at once', () => act(() => window.history.go(-2)), '/search'],
  ['a shortcut', () => fireEvent.keyDown(document.body, { key: 'h' }), '/home'],
])('asks before leaving with %s, stays where it was, and goes there once told to', async (_, go, to) => {
  await edit(); const here = place()
  type('Slow Mondays'); await go()
  expect(within(await question()).getByRole('button', { name: 'Keep editing' })).toHaveFocus()
  // The address stays that of the page on screen, also if it is reloaded now.
  expect(window.location.pathname).toBe('/channels/edit/c1')
  await userEvent.keyboard('{Enter}'); await noQuestion(); await at('/channels/edit/c1')
  expect(place()).toBe(here); expect(name()).toHaveValue('Slow Mondays')
  await go(); await question(); await userEvent.keyboard('{Escape}'); await noQuestion(); await at('/channels/edit/c1')
  await go(); await question(); press('Discard'); await at(to); await noQuestion()
  expect(closing()).toBe(false)
})
it('takes Back over the question as staying', async () => {
  await edit(); type('Slow Mondays')
  act(() => window.history.back()); await question(); act(() => window.history.back()); await noQuestion()
  await at('/channels/edit/c1'); expect(name()).toHaveValue('Slow Mondays')
})
it('asks a controller too, and B stays', async () => {
  const pad = fakeController()
  try {
    await edit(); await waitFor(() => expect(document.querySelector('[data-controller-ui]')).toBeInTheDocument()); await pad.read(); type('Slow Mondays'); await pad.press('b', 'b')
    expect(within(await question()).getByRole('button', { name: 'Keep editing' })).toHaveFocus()
    await pad.press('b'); await noQuestion(); await at('/channels/edit/c1')
    await pad.press('b'); await question(); await pad.press('down'); await waitFor(() => expect(screen.getByRole('button', { name: 'Discard' })).toHaveFocus())
    await pad.press('a'); await at('/channels')
  } finally { pad.restore() }
})
it('asks before another profile, and before signing out', async () => {
  await edit(); type('Slow Mondays')
  await openMenu('Ash'); await question(); press('Keep editing'); await noQuestion()
  expect(useAppStore.getState().activeProfileId).toBe('robin')
  await openMenu('Sign out'); await question(); press('Keep editing'); await noQuestion()
  expect(useAppStore.getState().token).toBe('session'); expect(name()).toHaveValue('Slow Mondays')
  await openMenu('Sign out'); await question(); press('Discard'); await at('/login'); await noQuestion()
})
it('does not hold up the login page when the session has ended', async () => {
  await edit(); type('Slow Mondays'); await act(async () => useAppStore.getState().setToken(null)); await at('/login'); await noQuestion()
})
it('takes a question about a dialog along when the session has ended', async () => {
  await edit(); const close = vi.fn(); act(() => discardThen(close, true)); await question()
  await act(async () => useAppStore.getState().setToken(null)); await at('/login'); await noQuestion(); expect(close).not.toHaveBeenCalled()
})
it('keeps the draft when the profiles cannot be loaded', async () => {
  const failing = async (path: string, options: { method?: string } = {}) => { if (path === '/api/profiles') { await new Promise(resolve => setTimeout(resolve, 1000)); throw new Error('Offline') } return answer(path, options) }
  request.mockImplementation(failing); await edit(); type('Slow Mondays'); const field = name()
  await waitFor(() => expect(currentClient()!.getQueryCache().findAll({ queryKey: ['profiles'] })[0]?.state.status).toBe('error'))
  expect(name()).toBe(field); expect(field).toHaveValue('Slow Mondays')
})
it('stays where someone went while a channel was being deleted', async () => {
  let deleted = () => {}
  request.mockImplementation((path: string, options: { method?: string } = {}) => options.method === 'DELETE' ? new Promise(resolve => { deleted = () => resolve(null) }) : Promise.resolve(answer(path, options)))
  await edit(); press('Delete channel'); fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete channel' }))
  await waitFor(() => expect(request).toHaveBeenCalledWith('/api/channels/c1', expect.objectContaining({ method: 'DELETE' })))
  await userEvent.keyboard('{Escape}'); press('Home'); await at('/home')
  await act(async () => deleted()); await act(() => new Promise(resolve => setTimeout(resolve, 600))); await at('/home')
})
it('switches profile once told to', async () => {
  await edit(); type('Slow Mondays'); await openMenu('Ash'); await question(); press('Discard')
  await waitFor(() => expect(useAppStore.getState().activeProfileId).toBe('ash'))
})
it('holds the tab open only while something is unsaved', async () => {
  await edit(); expect(closing()).toBe(false)
  type('Slow Mondays'); expect(closing()).toBe(true)
  type('Slow Sundays'); expect(closing()).toBe(false)
  act(() => window.history.back()); await at('/channels'); expect(screen.queryByRole('dialog')).toBeNull()
})
it('asks nothing after saving', async () => {
  await edit(); type('Slow Mondays'); press('Save channel'); await at('/channels')
  expect(screen.queryByRole('dialog')).toBeNull(); expect(closing()).toBe(false)
  expect(request).toHaveBeenCalledWith('/api/channels/c1', expect.objectContaining({ method: 'PUT', body: expect.objectContaining({ name: 'Slow Mondays' }) }))
})
it('still asks when saving failed', async () => {
  await edit(); type('Slow Mondays')
  request.mockImplementation(async (path: string, options: { method?: string } = {}) => { if (options.method === 'PUT') throw new Error('Could not save it'); return answer(path, options) })
  press('Save channel'); expect(await screen.findByText('Could not save it')).toBeInTheDocument()
  press('Home'); await question(); press('Keep editing'); expect(name()).toHaveValue('Slow Mondays')
})
it('moves between the pages of the draft without asking, and asks on those too', async () => {
  await edit(); type('Slow Mondays'); press(/^Time slots/)
  await screen.findByRole('button', { name: /Add slot/ }); expect(screen.queryByRole('dialog')).toBeNull()
  press('Home'); await question(); press('Keep editing'); await noQuestion()
  act(() => window.history.back()); await waitFor(() => expect(name()).toHaveValue('Slow Mondays')); expect(screen.queryByRole('dialog')).toBeNull()
})
it('asks about a mix that was begun but not added, and not about one that was only opened', async () => {
  await edit('/channels/new'); press(/^Make a mix/); await userEvent.click(await screen.findByRole('radio', { name: 'Films' }))
  press('Home'); await question(); press('Keep editing'); await noQuestion()
  await userEvent.click(screen.getByRole('radio', { name: 'Both' })); press('Home'); await at('/home')
})
it('keeps the draft through a background refresh, whether it fails or brings something else', async () => {
  await edit(); type('Slow Mondays'); const field = name()
  const refresh = () => act(async () => { await currentClient()!.refetchQueries({ queryKey: ['channel'] }) })
  const asked = () => request.mock.calls.filter(([path, options]) => path === '/api/channels/c1' && options?.method !== 'PUT').length, before = asked()
  request.mockImplementation(async (path: string, options) => { if (path === '/api/channels/c1') throw new Error('Offline'); return answer(path, options) })
  await refresh(); expect(asked()).toBeGreaterThan(before); expect(screen.queryByText('Offline')).toBeNull(); expect(name()).toBe(field); expect(field).toHaveValue('Slow Mondays')
  request.mockImplementation(async (path: string, options) => path === '/api/channels/c1' ? { ...details, name: 'From elsewhere' } : answer(path, options))
  await refresh(); expect(name()).toBe(field); expect(field).toHaveValue('Slow Mondays'); expect(closing()).toBe(true)
})
it('keeps a new channel while the guide it could not load is tried again', async () => {
  const offline = async (path: string, options: { method?: string } = {}) => { if (path === '/api/channels' || path.endsWith('/refresh')) throw new Error('Offline'); return answer(path, options) }
  request.mockImplementation(offline)
  await act(() => router.navigate({ href: '/channels/new' })); render(<WadiApp />)
  const field = await screen.findByRole('textbox', { name: 'Channel name' }); type('Slow Mondays')
  let load = () => {}
  request.mockImplementation((path: string, options) => path === '/api/channels' ? new Promise(resolve => { load = () => resolve(answer(path)) }) : offline(path, options))
  act(() => { void currentClient()!.refetchQueries({ queryKey: ['channels'] }) })
  expect(name()).toBe(field); await act(async () => load()); expect(name()).toBe(field); expect(field).toHaveValue('Slow Mondays')
})
