import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { leaveApp } from '@/test/leave-app'

import { DialogManagerProvider } from '@/components/dialogs'
import { ToastProvider } from '@/components/ui/toast'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/app-store'
import { fakeVideo } from '@/test/video'

import { router } from './router'

// The whole app on the test browser's own history. Drawing a page for the first time can take over a second on a busy machine.
configure({ asyncUtilTimeout: 5000 }); vi.setConfig({ testTimeout: 20_000 })
const request = vi.fn()
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => request(...args), ApiError: class extends Error {} }))
vi.mock('@/features/media/detail/player/web-source', async original => ({ ...await original<object>(), openFile: async () => 'closed' }))

const episodes = [[1, 1], [1, 2], [2, 1], [2, 2]].map(([season, episode]) => ({ id: `s${season}e${episode}`, videoIds: [`s${season}e${episode}`], addonIds: ['a'], title: `Part ${episode}`, season, episode, released: '2020-01-01', releasePrecision: 'date', releaseState: 'released', releaseConflicting: false, watched: false, position_seconds: 0 }))
// Just begun. One that began long ago is over as soon as it opens, and the channel goes back to the guide by itself.
const onAir = Math.floor(Date.now() / 1000)
const channel = { id: 'c1', number: 1, name: 'Channel one', colour: 'blue', mode: 'going', position: null, pending: null, items: [{ id: 7, video: null, start: onAir, end: 9e9, media: { type: 'movie', id: 'ferry', name: 'Night Ferry' } }] }
const answer = (path: string): unknown => {
  const [, , kind, type, id] = path.split('?')[0].split('/')
  if (path === '/api/auth/me') return { id: 'user', email: 'viewer@example.test' }
  if (path === '/api/profiles') return { items: [{ id: 'robin', name: 'Robin', avatar_key: 'avatar-1', theme_color: null }] }
  if (path === '/api/catalogs') return { items: ['movie', 'series'].map(type => ({ addon_id: 'a', addon_name: 'Synthetic', catalog: { type, id: 'c', name: 'Titles' } })) }
  if (path === '/api/addons') return { items: [{ id: 'a', manifest: { name: 'Synthetic', resources: ['stream'], types: ['movie', 'series'] } }] }
  if (path === '/api/settings/playback') return { stream_action: 'internal', external_player_template: '', external_player_preset: 'vlc' }
  if (path === '/api/settings/introdb') return { enabled: false }
  if (path.endsWith('/playback-settings')) return { settings: null }
  if (path.endsWith('/subtitle-style')) return { style: null }
  if (kind === 'catalog') return { responses: [{ addon_id: 'a', response: { metas: [{ id: type === 'series' ? 'show' : 'film', type, name: type === 'series' ? 'Paper Trail' : 'Synthetic film' }] } }] }
  if (path.endsWith('/playing')) return channel
  if (kind === 'channels') return { now: onAir, ready: true, pending: 0, channels: [channel] }
  if (kind === 'meta') return { responses: [{ addon_id: 'a', response: { meta: { id, type, name: `Title ${id}`, cast: ['Ada Example'] } } }] }
  if (kind === 'episodes') return { media_type: 'series', media_id: id, stale: false, items: episodes, sources: [] }
  if (kind === 'watch-data') return { media_type: type, media_id: id, items: [] }
  if (kind === 'streams') return { responses: [{ addon_id: 'a', response: { streams: [{ name: 'Source 1080p', url: `https://media.example/${id}.mp4` }] } }] }
  if (kind === 'titles') return { items: [{ id: 'similar', type: 'movie', name: 'Something similar' }] }
  if (kind === 'people') return { items: [{ id: 'theirs', type: 'movie', name: 'One of theirs' }], pending: 0, failed: false }
  return { items: [], responses: [] }
}
const asked = (part: string) => request.mock.calls.filter(([path]) => path.includes(part)).length

const at = () => { const { pathname, search } = router.state.location, { from, playback, ...rest } = search as Record<string, unknown>; void from; return [pathname, { ...rest, ...playback ? { playback: true } : {} }] }
const settled = (path: string, search = {}) => waitFor(() => { expect(router.state.status).toBe('idle'); expect(at()).toEqual([path, search]) })
/** Entries between where a test began and here. Whatever Back and the arrows do, this says whether they left anything behind. */
const steps = () => router.history.location.state.__TSR_index - began
const back = () => act(() => window.history.back()), forward = () => act(() => window.history.forward())
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }))
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TooltipProvider><ToastProvider><DialogManagerProvider><RouterProvider router={router} /></DialogManagerProvider></ToastProvider></TooltipProvider></QueryClientProvider>)
let began = 0, video: ReturnType<typeof fakeVideo>
const start = async (href: string) => { await act(() => router.navigate({ href })); router.history.flush(); began = router.history.location.state.__TSR_index; show() }

beforeAll(() => Promise.all([import('@/features/catalog/discover-page'), import('@/features/channels/channels-area'), import('@/features/media/detail'), import('@/features/settings/settings-area'), import('@/features/media/detail/player')]))
beforeEach(() => {
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  video = fakeVideo(); request.mockReset().mockImplementation(async (path: string) => answer(path))
  useAppStore.getState().setToken('session'); useAppStore.getState().setActiveProfileId('robin')
})
afterEach(() => { vi.restoreAllMocks(); leaveApp(); video.restore(); localStorage.clear(); sessionStorage.clear(); useAppStore.getState().setToken(null) })

const openShow = async () => { await start('/discover?type=series'); await press(/^Open Paper Trail/); await settled('/media/series/show') }

it('goes to the login page once when signed out', async () => {
  await start('/home'); await screen.findByRole('button', { name: /Profile and settings/ })
  const go = vi.spyOn(router, 'navigate')
  await act(async () => useAppStore.getState().setToken(null)); await settled('/login')
  expect(go).toHaveBeenCalledTimes(1)
})

it('still reaches the login page when another move overtakes it, and again the next time', async () => {
  await start('/settings/account'); await screen.findByRole('button', { name: 'Sign out' })
  const overtake = vi.fn(() => void router.navigate({ to: '/settings/playback' }))
  const stop = router.subscribe('onBeforeLoad', ({ toLocation }) => { if (toLocation.pathname === '/login') { stop(); queueMicrotask(overtake) } })
  await act(async () => useAppStore.getState().setToken(null)); await settled('/login')
  expect(overtake).toHaveBeenCalledTimes(1)
  await act(async () => useAppStore.getState().setToken('session')); await settled('/home')
  await act(async () => useAppStore.getState().setToken(null)); await settled('/login')
  await screen.findByRole('button', { name: 'Log in' })
})

it('closes an episode’s sources with Back or the arrow, and leaves the show only after that', async () => {
  await openShow()
  // Another season is not a step.
  await userEvent.click(await screen.findByRole('tab', { name: 'Season 2' })); await settled('/media/series/show', { season: '2' }); expect(steps()).toBe(1)
  await press(/^2\. Part 2/); await settled('/media/series/show', { season: '2', episode: 's2e2' }); expect(steps()).toBe(2)
  await waitFor(() => expect(asked('/streams/')).toBe(1))
  back(); await settled('/media/series/show', { season: '2' }); expect(screen.getByRole('button', { name: /^2\. Part 2/ })).toHaveFocus()
  forward(); await settled('/media/series/show', { season: '2', episode: 's2e2' })
  await press('Back to episodes'); await settled('/media/series/show', { season: '2' }); expect(steps()).toBe(1)
  expect(screen.getByRole('button', { name: /^2\. Part 2/ })).toHaveFocus(); expect(asked('/streams/')).toBe(1)
  back(); await settled('/discover', { type: 'series' }); expect(steps()).toBe(0)
})
it('stays where it was scrolled to when Back closes an episode, and not when it leaves the show', async () => {
  await openShow(); await press(/^2\. Part 2/); await settled('/media/series/show', { season: '1', episode: 's1e2' })
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  back(); await settled('/media/series/show'); await screen.findByRole('button', { name: /^2\. Part 2/ }); expect(scroll).not.toHaveBeenCalled()
  forward(); await settled('/media/series/show', { season: '1', episode: 's1e2' }); expect(scroll).not.toHaveBeenCalled()
  back(); await settled('/media/series/show'); back(); await settled('/discover', { type: 'series' }); await waitFor(() => expect(scroll).toHaveBeenCalled())
})
it('leaves the show from its own arrow however much is open on it, back to the one entry it came from', async () => {
  await openShow(); await press(/^1\. Part 1/); await settled('/media/series/show', { season: '1', episode: 's1e1' })
  await press('Back'); await settled('/discover', { type: 'series' }); expect(steps()).toBe(0)
})
it.each(['Back', 'the arrow'])('closes the player with %s, once, onto the sources it was opened from', async way => {
  await openShow(); await press(/^2\. Part 2/); await press(/^Source 1080p, from/); await settled('/media/series/show', { season: '1', episode: 's1e2', playback: true }); expect(steps()).toBe(3)
  await waitFor(() => expect(video.sources).toHaveBeenCalledTimes(1))
  if (way === 'Back') back(); else await press('Back')
  await settled('/media/series/show', { season: '1', episode: 's1e2' }); expect(steps()).toBe(2); expect(document.querySelector('video')).toBeNull()
  back(); await settled('/media/series/show'); back(); await settled('/discover', { type: 'series' })
  expect(video.sources).toHaveBeenCalledTimes(1); expect(asked('/streams/')).toBe(1)
})
it('comes back from a film’s player to its one page', async () => {
  await start('/discover?type=movie'); await press(/^Open Synthetic film/); await press(/^Source 1080p, from/); await settled('/media/movie/film', { playback: true })
  await press('Back'); await settled('/media/movie/film'); expect(steps()).toBe(1)
})
it.each(['Back', 'the arrow'])('follows the player to another episode, with %s', async way => {
  await openShow(); await press(/^2\. Part 2/); await press(/^Source 1080p, from/); await waitFor(() => expect(video.sources).toHaveBeenCalled())
  // What the player does when it moves on.
  const { search } = router.state.location as { search: { playback: string } }
  await act(() => router.navigate({ to: '/media/$type/$id', params: { type: 'series', id: 'show' }, search: { ...search, episode: 's2e1', season: '2' }, replace: true }))
  if (way === 'Back') back(); else await press('Back')
  await settled('/media/series/show', { season: '2', episode: 's2e1' }); expect(await screen.findByRole('heading', { name: '1. Part 1' })).toBeInTheDocument(); expect(steps()).toBe(2)
  back(); await settled('/media/series/show'); expect(screen.getByRole('tab', { name: 'Season 2' })).toHaveAttribute('aria-selected', 'true')
})
it('goes back through a similar title and someone’s title one at a time', async () => {
  await start('/discover?type=movie'); await press(/^Open Synthetic film/); await press(/Something similar/); await settled('/media/movie/similar')
  await press(/Ada Example/); fireEvent.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: /One of theirs/ })); await settled('/media/movie/theirs'); expect(steps()).toBe(3)
  back(); await settled('/media/movie/similar'); expect(screen.queryByRole('dialog')).toBeNull()
  await press('Back'); await settled('/media/movie/film'); expect(steps()).toBe(1)
  await press('Back'); await settled('/discover', { type: 'movie' }); expect(steps()).toBe(0)
})
it('takes two presses for one', async () => {
  await start('/discover?type=movie'); const card = await screen.findByRole('button', { name: /^Open Synthetic film/ })
  fireEvent.click(card); fireEvent.click(card); await settled('/media/movie/film'); expect(steps()).toBe(1)
  await press(/Something similar/); await settled('/media/movie/similar')
  const arrow = await screen.findByRole('button', { name: 'Back' }); fireEvent.click(arrow); fireEvent.click(arrow); await settled('/media/movie/film')
})
it('has somewhere to go from a link with nothing behind it, and stays in the app', async () => {
  await start('/media/series/show?videoId=s1e2'); await press('Back to episodes'); await settled('/media/series/show', { season: '1' }); expect(steps()).toBe(0)
  await press(/^1\. Part 1/); await settled('/media/series/show', { season: '1', episode: 's1e1' })
  // Past the sources and the page itself.
  await press('Back'); await settled('/home'); expect(steps()).toBe(0)
})
it('returns from Details to the channel, and from the channel to the guide', async () => {
  await start('/channels'); await act(() => router.navigate({ href: '/channels/watch?channel=c1' }))
  await act(() => router.navigate({ href: '/media/movie/ferry?from=%2Fchannels%2Fwatch%3Fchannel%3Dc1' })); await settled('/media/movie/ferry'); await screen.findByRole('group', { name: /details/ })
  await press('Back'); await settled('/channels/watch', { channel: 'c1' }); expect(steps()).toBe(1)
  await press(/^Back/); await settled('/channels'); expect(steps()).toBe(0)
})
it('undoes the pages over a new channel one by one, and its own arrow leaves nothing behind', async () => {
  await start('/channels'); await act(() => router.navigate({ href: '/channels/new' })); await press(/^Add a list/); await settled('/channels/new', { add: 'lists' })
  back(); await settled('/channels/new'); forward(); await settled('/channels/new', { add: 'lists' })
  await press('Done'); await settled('/channels/new'); expect(steps()).toBe(1)
  await press('Back to the guide'); await settled('/channels'); expect(steps()).toBe(0)
})
it('goes back from a settings page to the one above it, or puts that in its place', async () => {
  await start('/settings/playback'); fireEvent.click(await screen.findByRole('link', { name: /Fine tuning/ })); await settled('/settings/playback/fine-tuning')
  fireEvent.click(await screen.findByRole('link', { name: 'Back to Playback' })); await settled('/settings/playback'); expect(steps()).toBe(0)
  await act(() => router.navigate({ href: '/settings/subtitles/exact', replace: true })); fireEvent.click(await screen.findByRole('link', { name: 'Back to Subtitles' })); await settled('/settings/subtitles'); expect(steps()).toBe(0)
})
it('closes a sheet or menu first, on the page it was opened from', async () => {
  await start('/discover?type=movie'); await press(/^Open Synthetic film/); await press(/Ada Example/); await screen.findByRole('dialog')
  back(); await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); await settled('/media/movie/film'); expect(steps()).toBe(1)
  // Closed by hand, it leaves nothing to go back through.
  await press(/Ada Example/); fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Close' })); await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  back(); await settled('/discover', { type: 'movie' })
})
it('closes a panel over the video before the video', async () => {
  await start('/discover?type=movie'); await press(/^Open Synthetic film/); await press(/^Source 1080p, from/); await waitFor(() => expect(video.sources).toHaveBeenCalledTimes(1))
  await press(/^Audio & subtitles/); await screen.findByRole('dialog')
  back(); await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); await settled('/media/movie/film', { playback: true }); expect(video.sources).toHaveBeenCalledTimes(1)
  back(); await settled('/media/movie/film')
})
it('ends up beside its address when the browser drops the step that keeps a sheet’s page', async () => {
  await start('/discover?type=movie'); await press(/^Open Synthetic film/); await press(/Ada Example/); await screen.findByRole('dialog')
  const go = vi.spyOn(window.history, 'go').mockImplementationOnce(() => {})
  back(); await waitFor(() => expect(go).toHaveBeenCalledTimes(1)); expect(window.location.pathname).toBe('/discover')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); expect(window.location.pathname).toBe('/media/movie/film'); await settled('/media/movie/film'); expect(steps()).toBe(1)
  back(); await settled('/discover', { type: 'movie' })
})
it('has an arrow that still works when the browser has forgotten the page behind it', async () => {
  await start('/discover?type=movie'); await press(/^Open Synthetic film/); await settled('/media/movie/film')
  vi.spyOn(window.history, 'go').mockImplementationOnce(() => {})
  await press('Back'); await settled('/discover', { type: 'movie' }); expect(window.location.pathname).toBe('/discover')
  await press(/^Open Synthetic film/); await press('Back'); await settled('/discover', { type: 'movie' }); expect(steps()).toBe(1)
})
