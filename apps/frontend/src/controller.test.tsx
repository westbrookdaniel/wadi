import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { act, configure, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { leaveApp } from '@/test/leave-app'

import { openScope } from '@/api/query-scope'
import { DialogManagerProvider } from '@/components/dialogs'
import { ToastProvider } from '@/components/ui/toast'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Controller } from '@/features/controller'
import { useAppStore } from '@/store/app-store'
import { fakeController, hints } from '@/test/controller'
import { fakeVideo } from '@/test/video'

import { router } from './router'

// The whole app with nothing but a controller.
configure({ asyncUtilTimeout: 5000 }); vi.setConfig({ testTimeout: 30_000 })
const request = vi.fn()
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => request(...args), ApiError: class extends Error {} }))
vi.mock('@/features/media/detail/player/web-source', async original => ({ ...await original<object>(), openFile: async () => 'closed' }))

const episodes = [1, 2].map(episode => ({ id: `e${episode}`, videoIds: [`e${episode}`], addonIds: ['a'], title: `Part ${episode}`, season: 1, episode, released: '2020-01-01', releasePrecision: 'date', releaseState: 'released', releaseConflicting: false, watched: false, position_seconds: 0 }))
const list = { id: 'saved', name: 'Saved', is_default: true, description: null, created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' }
const answer = (path: string): unknown => {
  const [, , kind, type, id] = path.split('?')[0].split('/')
  if (path === '/api/auth/me') return { id: 'user', email: 'viewer@example.test' }
  if (path === '/api/profiles') return { items: [{ id: 'robin', name: 'Robin', avatar_key: 'avatar-1', theme_color: null }] }
  if (path === '/api/catalogs') return { items: ['movie', 'series'].map(type => ({ addon_id: 'a', addon_name: 'Synthetic', catalog: { type, id: 'c', name: 'Titles' } })) }
  if (path === '/api/addons') return { items: [{ id: 'a', manifest: { name: 'Synthetic', resources: ['stream'], types: ['movie', 'series'] } }] }
  if (path === '/api/settings/playback') return { stream_action: 'internal', external_player_template: '', external_player_preset: 'vlc' }
  if (path === '/api/settings/introdb') return { enabled: false }
  if (path === '/api/lists') return { items: [list] }
  if (path.endsWith('/playback-settings')) return { settings: null }
  if (path.endsWith('/subtitle-style')) return { style: null }
  if (kind === 'catalog') return { responses: [{ addon_id: 'a', response: { metas: ['First', 'Second'].map(name => ({ id: name.toLowerCase(), type, name })) } }] }
  if (kind === 'meta') return { responses: [{ addon_id: 'a', response: { meta: { id, type, name: `Title ${id}` } } }] }
  if (kind === 'episodes') return { media_type: 'series', media_id: id, stale: false, items: episodes, sources: [] }
  if (kind === 'watch-data') return { media_type: type, media_id: id, items: [] }
  if (kind === 'streams') return { responses: [{ addon_id: 'a', response: { streams: ['1080p', '720p'].map(name => ({ name: `Source ${name}`, url: `https://media.example/${name}.mp4` })) } }] }
  return { items: [], responses: [] }
}
let pad: ReturnType<typeof fakeController>, video: ReturnType<typeof fakeVideo>
const path = () => router.state.location.pathname
const start = async (href: string) => {
  await act(() => router.navigate({ href })); router.history.flush()
  render(<QueryClientProvider client={openScope(1, 'robin').client}><TooltipProvider><ToastProvider><DialogManagerProvider><RouterProvider router={router} /><Controller /></DialogManagerProvider></ToastProvider></TooltipProvider></QueryClientProvider>)
  await waitFor(() => expect(document.querySelector('[data-controller-ui]')).toBeInTheDocument()); await pad.read()
}
const on = (name: string | RegExp) => waitFor(() => { const focused = document.activeElement; expect(focused?.getAttribute('aria-label') ?? focused?.textContent).toMatch(name) })
const says = (...expected: string[]) => waitFor(() => expect(hints()).toEqual(expect.arrayContaining(expected)))

beforeAll(() => Promise.all([import('@/features/catalog/discover-page'), import('@/features/media/detail'), import('@/features/settings/settings-area'), import('@/features/media/detail/player'), import('@/features/controller/engine-view')]))
beforeEach(() => {
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  video = fakeVideo(); pad = fakeController(); request.mockReset().mockImplementation(async (path: string) => answer(path))
  useAppStore.getState().setToken('session'); useAppStore.getState().setActiveProfileId('robin')
})
afterEach(() => { vi.restoreAllMocks(); leaveApp(); video.restore(); pad.restore(); localStorage.clear(); sessionStorage.clear(); useAppStore.getState().setToken(null) })

it('goes from a row of posters to the film and all the way back, to where each step was left', async () => {
  await start('/discover?type=series'); const poster = await screen.findByRole('button', { name: /^Open Second/ })
  await pad.press('down'); act(() => poster.focus()); await says('A Open', 'X Save')
  await pad.press('a'); await waitFor(() => expect(path()).toBe('/media/series/second'))
  // An episode, not the arrow at the top.
  await on(/^1\. Part 1/); await pad.press('down'); act(() => screen.getByRole('button', { name: /^2\. Part 2/ }).focus()); await pad.press('a')
  await on(/^Source 1080p/); await pad.press('a')
  await waitFor(() => expect(video.play).toHaveBeenCalled()); await says('A Pause', 'left/right 5 sec', 'B Hide'); expect(document.body).toHaveFocus()

  const film = () => document.querySelector('video')!
  await pad.press('a'); await waitFor(() => expect(film().paused).toBe(true)); await says('A Play', 'B Back')
  video.positions.mockClear(); await pad.press('right', 'right', 'rb'); expect(video.positions.mock.calls.at(-1)).toEqual([40])
  await pad.press('up'); expect(document.activeElement?.closest('.player-chrome')).not.toBeNull()
  // B lets go of the controls first, and leaves after that.
  await pad.press('b'); await waitFor(() => expect(document.body).toHaveFocus()); expect(film()).toBeInTheDocument()
  await pad.press('b'); await waitFor(() => expect(film()).toBeNull()); await on(/^Source 1080p/)
  await pad.press('b'); await on(/^2\. Part 2/)
  await pad.press('b'); await waitFor(() => expect(path()).toBe('/discover')); await on(/^Open Second/)
})
it('saves with X what has the focus', async () => {
  await start('/discover?type=movie'); const poster = await screen.findByRole('button', { name: /^Open First/ })
  await pad.press('down'); act(() => poster.focus()); await says('X Save'); await pad.press('x')
  await waitFor(() => expect(request.mock.calls.some(([path, options]) => /^\/api\/lists\/saved/.test(path) && options?.method && options.method !== 'GET')).toBe(true))
})
it('searches with its own keyboard', async () => {
  await start('/search'); await screen.findByRole('searchbox'); await pad.press('down'); act(() => screen.getByRole('searchbox').focus()); await says('A Type')
  await pad.press('a'); await says('A Type', 'X Delete', 'Y Space', 'B Close')
  for (const key of 'moth') fireEvent.click([...document.querySelectorAll('.pad-panel button')].find(button => button.textContent === key)!)
  expect(screen.getByRole('searchbox')).toHaveValue('moth')
  await pad.press('x', 'b'); expect(screen.getByRole('searchbox')).toHaveValue('mot'); expect(document.querySelector('.pad-panel')).toBeNull(); expect(path()).toBe('/search')
})
