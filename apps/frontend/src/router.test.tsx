import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { leaveApp } from '@/test/leave-app'
import { DialogManagerProvider } from '@/components/dialogs'
import { ToastProvider } from '@/components/ui/toast'
import { TooltipProvider } from '@/components/ui/tooltip'
import { savePlaybackSession } from '@/features/media/detail/playback-session'
import { useAppStore } from '@/store/app-store'
import { useDeviceStore } from '@/store/device-store'
import { bootScript } from './features/app-shell/boot-shell'
import { router } from './router'

const broken = vi.hoisted(() => ({ page: false, frame: false }))
vi.mock('@/features/catalog/discover-page', async original => { const { DiscoverPage: Page, ...rest } = await original<typeof import('@/features/catalog/discover-page')>(); return { ...rest, DiscoverPage: (props: Parameters<typeof Page>[0]) => { if (broken.page) throw new TypeError('secret of undefined'); return <Page {...props} /> } } })
vi.mock('@/features/catalog/release-provider', async original => { const { ReleaseProvider: Provider } = await original<typeof import('@/features/catalog/release-provider')>(); return { ReleaseProvider: (props: Parameters<typeof Provider>[0]) => { if (broken.frame) throw new TypeError('secret of undefined'); return <Provider {...props} /> } } })

const request = vi.fn()
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => request(...args), ApiError: class extends Error {} }))

const answers: Record<string, unknown> = {
  '/api/auth/me': { id: 'user', email: 'viewer@example.test' },
  '/api/profiles': { items: [{ id: 'robin', name: 'Robin', avatar_key: 'avatar-1', theme_color: null }] },
  '/api/lists': { items: [] },
  '/api/catalogs': { items: [{ addon_id: 'a', addon_name: 'Synthetic', catalog: { type: 'movie', id: 'c', name: 'Films', extra: [{ name: 'director' }] } }] },
}
// These pages load on demand, which can outlast a wait on a busy computer.
beforeAll(() => Promise.all([import('@/features/catalog/discover-page'), import('@/features/channels/channels-area')]))
beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  useAppStore.getState().setToken('session')
  useAppStore.getState().setActiveProfileId('robin')
  // Anything without an answer stays pending, as on a slow connection.
  request.mockImplementation((path: string) => path in answers ? Promise.resolve(answers[path])
    : path.startsWith('/api/catalog/') ? Promise.resolve({ responses: [{ addon_id: 'a', response: { metas: [{ id: 'film', type: 'movie', name: 'Synthetic film' }] } }] })
    : new Promise(() => {}))
})
afterEach(() => { leaveApp(); useAppStore.getState().setToken(null) })

const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TooltipProvider><ToastProvider><DialogManagerProvider><RouterProvider router={router} /></DialogManagerProvider></ToastProvider></TooltipProvider></QueryClientProvider>)

it('never presents a stand-in as the name of a film that is still loading', async () => {
  const playback = savePlaybackSession({ url: 'https://example.invalid/film.mkv', name: 'Synthetic source' }, { mediaType: 'movie', mediaId: 'film', videoId: null })
  await act(() => router.navigate({ to: '/media/$type/$id', params: { type: 'movie', id: 'film' }, search: { playback } }))
  show()
  await waitFor(() => expect(document.querySelector('.opening-screen')).toBeInTheDocument())
  expect(document.querySelector('.opening-title')).toBeEmptyDOMElement()
})

it('returns to a filter typed just before a title was opened', async () => {
  await act(() => router.navigate({ to: '/discover', search: { type: 'movie' } }))
  show()
  const card = await screen.findByRole('button', { name: /Synthetic film/ })
  fireEvent.change(screen.getByRole('textbox', { name: 'Director' }), { target: { value: 'Ann' } })
  fireEvent.click(card)
  await waitFor(() => expect(router.state.location.pathname).toBe('/media/movie/film'))
  expect((router.state.location.search as { from: string }).from).toContain('Ann')
  act(() => router.history.back())
  expect(await screen.findByRole('textbox', { name: 'Director' })).toHaveValue('Ann')
})

it('goes back from a title to the channel it was on, without starting the programme over', async () => {
  await act(() => router.navigate({ to: '/channels/$', params: { _splat: 'watch' }, search: { channel: 'c1' } }))
  await act(() => router.navigate({ to: '/media/$type/$id', params: { type: 'movie', id: 'film' }, search: { from: '/channels/watch?channel=c1&start=true' } }))
  show()
  fireEvent.click(await screen.findByRole('button', { name: 'Back' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/channels/watch'))
  expect(router.state.location.search).toEqual({ channel: 'c1' })
})

it('goes back through the titles opened from one another, then to where it all began', async () => {
  const at = () => [router.state.location.pathname, (router.state.location.search as { episode?: string }).episode]
  const from = '/media/series/show?from=%2Fdiscover%3Ftype%3Dmovie&episode=e2'
  await act(() => router.navigate({ to: '/media/$type/$id', params: { type: 'movie', id: 'film' }, search: { from } }))
  show()
  fireEvent.click(await screen.findByRole('button', { name: 'Back' }))
  await waitFor(() => expect(at()).toEqual(['/media/series/show', 'e2']))
  fireEvent.click(await screen.findByRole('button', { name: 'Back' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/discover'))
  expect(router.state.location.search).toMatchObject({ type: 'movie' })
})

it('leaves the page over a channel being made the way it came, so Back goes on to the guide', async () => {
  request.mockImplementation((path: string) => path in answers ? Promise.resolve(answers[path]) : path === '/api/channels' ? Promise.resolve({ now: 0, ready: true, pending: 0, channels: [] }) : new Promise(() => {}))
  await act(() => router.navigate({ to: '/channels' })); await act(() => router.navigate({ to: '/channels/$', params: { _splat: 'new' } }))
  show()
  fireEvent.click(await screen.findByRole('button', { name: /^Add a list/ })); await waitFor(() => expect(router.state.location.search).toEqual({ add: 'lists' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Done' })); await waitFor(() => expect(router.state.location.search).toEqual({}))
  expect(router.state.location.pathname).toBe('/channels/new')
  act(() => router.history.back()); await waitFor(() => expect(router.state.location.pathname).toBe('/channels'))
})

describe('a page that crashes', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {}) })
  afterEach(() => { broken.page = broken.frame = false; vi.restoreAllMocks() })
  const crashed = async () => { expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong'); expect(document.body.textContent).not.toContain('secret'); expect(screen.getByRole('button', { name: 'Go to Home' })).toBeInTheDocument() }

  it('keeps the navigation, and opens when tried again', async () => {
    broken.page = true; await act(() => router.navigate({ to: '/discover' })); show(); await crashed()
    expect(screen.getByRole('complementary', { name: 'Primary navigation' })).toBeInTheDocument()
    broken.page = false; fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: /Synthetic film/ })).toBeInTheDocument()
  })
  it('asks for the data again when that is what it crashed on', async () => {
    const answer = request.getMockImplementation()!
    request.mockImplementation((path: string) => path === '/api/catalogs' ? Promise.resolve({ items: [{}] }) : answer(path))
    await act(() => router.navigate({ to: '/discover' })); show(); await crashed()
    request.mockImplementation(answer); fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: /Synthetic film/ })).toBeInTheDocument()
  })
  it('can be left with the navigation, and by going Home', async () => {
    broken.page = true; await act(() => router.navigate({ to: '/discover' })); show(); await crashed()
    fireEvent.click(screen.getByRole('button', { name: 'Search' })); expect(await screen.findByRole('searchbox')).toBeInTheDocument()
    await act(() => router.navigate({ to: '/discover' })); await crashed()
    fireEvent.click(screen.getByRole('button', { name: 'Go to Home' })); await waitFor(() => expect(router.state.location.pathname).toBe('/home'))
    expect(await screen.findByLabelText('Loading home page')).toBeInTheDocument(); expect(screen.queryByText('Something went wrong')).toBeNull()
  })
  it('has a way on even when the frame around it crashed', async () => {
    broken.frame = true; await act(() => router.navigate({ to: '/discover' })); show(); await crashed()
    broken.frame = false; fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: /Synthetic film/ })).toBeInTheDocument()
  })
})

describe('a cold start', () => {
  const programme = { id: 7, video: null, start: 0, end: 9e9, media: { type: 'movie', id: 'ferry', name: 'Night Ferry' } }
  const guide = (ids: string[]) => { request.mockImplementation((path: string) => path in answers ? Promise.resolve(answers[path])
    : path.startsWith('/api/channels') ? Promise.resolve({ now: 0, ready: true, pending: 0, channels: ids.map((id, index) => ({ id, number: index + 1, name: `Channel ${id}`, colour: 'blue', mode: 'going', position: null, items: [programme], pending: null })) })
    : new Promise(() => {})) }
  const last = (more = {}) => { const at = Date.now() / 1000 - 600; localStorage.setItem('wadi.last-channel', JSON.stringify({ profile: 'robin', channel: 'c1', item: 7, live: true, at, until: at + 3600, keep: at + 5400, ...more })) }
  const plays = (stream_action: string) => localStorage.setItem('wadi.device.playback.v1', JSON.stringify({ stream_action, external_player_template: '', external_player_preset: 'vlc' }))
  /** A new router loads the page it starts on. The one here has been in use, so it has to be told. */
  const open = () => { show(); act(() => void router.load()) }
  /** Opens Wadi at an address, with what an earlier visit left on this device. */
  const start = async (to: string, prepare = () => last()) => { await act(() => router.navigate({ to })); prepare(); act(() => { new Function(bootScript)() }); open() }
  const at = () => router.state.location.pathname
  const settled = (path: string) => waitFor(() => { expect(router.state.status).toBe('idle'); expect(at()).toBe(path) })
  const watching = async () => { expect(await screen.findByRole('button', { name: 'Open in VLC' })).toBeInTheDocument(); await settled('/channels/watch') }
  beforeEach(() => { sessionStorage.clear(); vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); guide(['c1', 'c2']); plays('external') })
  afterEach(() => { leaveApp(); localStorage.clear(); vi.unstubAllGlobals() })

  it('goes back to the channel, looks for nothing, and leaves it for good', async () => {
    await start('/home'); await watching()
    expect(router.state.location.search).toEqual({ channel: 'c1' }); expect(request.mock.calls.some(([path]) => path.startsWith('/api/streams'))).toBe(false)
    act(() => router.history.back()); await settled('/home'); expect(localStorage.getItem('wadi.last-channel')).toBeNull()
    act(() => router.history.forward()); await settled('/channels/watch'); expect(await screen.findByRole('button', { name: 'Play in VLC' })).toBeInTheDocument()
  })
  it('has the usual way back to the guide', async () => {
    await start('/home'); await watching(); fireEvent.click(screen.getByRole('button', { name: 'Back to the guide' }))
    await settled('/channels'); expect(localStorage.getItem('wadi.last-channel')).toBeNull()
  })
  it.each([
    ['too late', () => last({ keep: Date.now() / 1000 - 1 })],
    ['for another profile', () => last({ profile: 'ann' })],
    ['when videos play in Wadi now', () => { last(); plays('internal') }],
    ['with nothing remembered', () => {}],
    ['with something unreadable', () => localStorage.setItem('wadi.last-channel', '{')],
    ['when this tab still knows the channel', () => { last(); sessionStorage.setItem('wadi.channel.robin', JSON.stringify({ channel: 'c1', live: true, at: Date.now() / 1000, until: 9e9, stream: {}, item: programme })) }],
  ])('opens Home %s', async (_, prepare) => {
    await start('/home', prepare); await settled('/home'); expect(localStorage.getItem('wadi.last-channel')).toBeNull()
  })
  it('stays at any other address, which counts as leaving', async () => {
    await start('/search'); await settled('/search'); expect(localStorage.getItem('wadi.last-channel')).toBeNull()
  })
  it('opens Home when the channel has been deleted', async () => {
    guide(['c2']); await start('/home'); await settled('/home'); expect(screen.queryByText(/isn’t there any more/)).toBeNull(); expect(localStorage.getItem('wadi.last-channel')).toBeNull()
  })
  it('is not forgotten because a link to another page is loaded early', async () => {
    await start('/home'); await watching(); await act(() => router.preloadRoute({ to: '/settings/playback' }))
    expect(localStorage.getItem('wadi.last-channel')).not.toBeNull()
  })
  it.each([
    ['runs out while Wadi starts', () => localStorage.removeItem('wadi.last-channel')],
    ['is damaged', () => last({ item: 'seven' })],
    ['turns out to play in Wadi', () => { localStorage.setItem('wadi.device.playback.v1', JSON.stringify({ stream_action: 'external' })); const one = request.getMockImplementation()!; request.mockImplementation((path: string) => path === '/api/settings/playback' ? Promise.resolve({ stream_action: 'internal' }) : one(path)) }],
  ])('opens Home, and plays nothing, when what was remembered %s', async (_, change) => {
    await act(() => router.navigate({ to: '/home' })); last(); act(() => { new Function(bootScript)() }); expect(location.pathname).toBe('/channels/watch')
    change(); open(); await settled('/home'); expect(screen.queryByTestId('player')).toBeNull()
  })
  it.each([['Robin', '/channels/watch'], ['Ann', '/home']])('asks who is watching first where that is on, and %s goes to %s', async (name, path) => {
    const { items } = answers['/api/profiles'] as { items: object[] }, one = request.getMockImplementation()!
    request.mockImplementation((to: string) => to === '/api/profiles' ? Promise.resolve({ items: [...items, { ...items[0], id: 'ann', name: 'Ann' }] }) : to.startsWith('/api/channels') && useAppStore.getState().activeProfileId === 'ann' ? Promise.resolve({ now: 0, ready: true, pending: 0, channels: [] }) : one(to))
    act(() => useDeviceStore.setState({ askForProfile: true })); await start('/home')
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(name) })); await settled(path)
    act(() => useDeviceStore.setState({ askForProfile: false }))
  })
  it('opens sign-in, and later Home, for whoever signed out', async () => {
    await start('/home'); await watching(); act(() => useAppStore.getState().setToken(null)); await settled('/login'); expect(localStorage.getItem('wadi.last-channel')).toBeNull()
  })
})
