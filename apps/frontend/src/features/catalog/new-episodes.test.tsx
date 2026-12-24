import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ToastProvider } from '@/components/ui/toast'
import { useToastStore } from '@/components/ui/toast-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/app-store'
import { useDeviceStore } from '@/store/device-store'
import { createSettingsApi } from '../../../../../scripts/browser-qa/settings-api.mjs'
import type { OpenMedia } from './new-episodes'
import { NewEpisodesBell } from './new-episodes-bell'
import { ReleaseProvider } from './release-provider'

const request = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', async original => ({ ...await original<typeof import('@/api/client')>(), apiRequest: request }))
const ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString()
const episode = (id: string, released: string, number = 1, more = {}) => ({ id, title: `Part ${id}`, season: 1, episode: number, released, releasePrecision: 'instant', releaseState: 'released', releaseConflicting: false, videoIds: [id, `other:${id}`], addonIds: ['a'], watched: false, position_seconds: 0, ...more })
const show = (id: string, ...episodes: unknown[]) => ({ media_id: id, title: `Show ${id}`, poster: `/${id}.jpg`, fresh: true, episodes })
let api: ReturnType<typeof createSettingsApi>, fail: string | null, opened: ReturnType<typeof vi.fn<OpenMedia>>
const bell = () => screen.getByRole('button', { name: /^New episodes/ })
const panel = () => screen.getByRole('dialog', { name: 'New episodes' })
const lines = () => within(panel()).getAllByRole('listitem').map(line => line.querySelector('button')!.textContent)
const saved = () => (api.state.bells as Record<string, { opened_at: string | null; cleared: string[][] }>)['qa-profile']
function open(shows: unknown[], bellState?: object) {
  Object.assign(api.state, { shows, bells: bellState ? { 'qa-profile': bellState } : {} })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><ToastProvider><TooltipProvider><ReleaseProvider browsing navigation><NewEpisodesBell onOpenMedia={opened} /></ReleaseProvider><button type="button">Outside</button></TooltipProvider></ToastProvider></QueryClientProvider>)
}
beforeEach(() => {
  api = createSettingsApi(); fail = null; opened = vi.fn<OpenMedia>(); useAppStore.setState({ activeProfileId: 'qa-profile' })
  request.mockImplementation(async (path: string, options: { method?: string; body?: object; profileId?: string } = {}) => {
    if (fail && path.startsWith(fail)) throw new Error('Offline')
    return structuredClone(api.handle({ profileId: 'qa-profile', ...options, path } as Parameters<typeof api.handle>[0])!.body)
  })
})
afterEach(() => { cleanup(); useToastStore.setState({ items: [] }); useDeviceStore.setState({ spoilers: 'off' }) })

it('counts shows that are new since the list was last opened, and keeps their dots until it closes', async () => {
  open([show('a', episode('a1', ago(1))), show('b', episode('b1', ago(2), 1), episode('b2', ago(1.5), 2)), show('c', episode('c1', ago(5)))], { opened_at: ago(3), cleared: [] })
  await waitFor(() => expect(bell()).toHaveAccessibleName('New episodes, 2 new'))
  expect(screen.getAllByRole('status')[0]).toHaveTextContent('2 new')
  await userEvent.click(bell())
  expect(lines()).toEqual(['Show aS1 E1, Part a1New', 'Show b2 episodesNew', 'Show cS1 E1, Part c1'])
  expect(panel()).toHaveFocus()
  await waitFor(() => expect(Date.parse(saved().opened_at!)).toBeGreaterThan(Date.now() - 5000))
  expect(screen.getAllByText('New')).toHaveLength(2)
  // The list says it, and a message says what was cleared.
  expect(screen.queryByText(/2 new/)).toBeNull()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(bell()).toHaveFocus(); expect(bell()).toHaveAccessibleName('New episodes')
  await userEvent.click(bell())
  expect(lines()).toHaveLength(3); expect(screen.queryByText('New')).toBeNull()
})
it('opens the first unwatched of several episodes', async () => {
  open([show('b', episode('b1', ago(3), 1, { watched: true }), episode('b2', ago(2), 2), episode('b3', ago(1), 3))])
  await userEvent.click(await screen.findByRole('button', { name: 'New episodes, 1 new' }))
  await userEvent.click(within(panel()).getByRole('button', { name: /^Show b/ }))
  expect(opened).toHaveBeenCalledWith(expect.objectContaining({ id: 'b', type: 'series', name: 'Show b' }), 'b2')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})
it('clears one line under every name its episodes have, moves the focus on, and brings it back with Undo', async () => {
  open([show('a', episode('a1', ago(1))), show('b', episode('b1', ago(2)))])
  await userEvent.click(await screen.findByRole('button', { name: 'New episodes, 2 new' }))
  await userEvent.click(screen.getByRole('button', { name: 'Clear Show a' }))
  expect(lines()).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'Clear Show b' })).toHaveFocus()
  await waitFor(() => expect(saved().cleared).toEqual([['a', 'a1'], ['a', 'other:a1']]))
  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(lines()).toHaveLength(2))
  await waitFor(() => expect(saved().cleared).toEqual([]))
  await userEvent.click(screen.getByRole('button', { name: 'Clear all' }))
  expect(within(panel()).getByText('Nothing new')).toBeInTheDocument()
  expect(panel()).toHaveFocus(); expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull()
  await waitFor(() => expect(saved().cleared).toHaveLength(4))
})
it('puts a line back when it could not be cleared', async () => {
  open([show('a', episode('a1', ago(1)))])
  await userEvent.click(await screen.findByRole('button', { name: 'New episodes, 1 new' }))
  fail = '/api/new-episodes/cleared'
  await userEvent.click(screen.getByRole('button', { name: 'Clear Show a' }))
  expect(await screen.findByText(/Could not update New episodes/)).toBeInTheDocument()
  expect(lines()).toHaveLength(1)
})
it('stays, without a count, when nothing is new', async () => {
  open([show('a', episode('a1', ago(1), 1, { watched: true })), show('soon', episode('s1', ago(-1), 1, { releaseState: 'upcoming' }))])
  await userEvent.click(bell())
  expect(await within(panel()).findByText('Nothing new')).toBeInTheDocument()
  expect(bell()).toHaveAccessibleName('New episodes')
  expect(saved()).toBeUndefined()
})
it('is gone for whoever had hidden the row on Home', async () => {
  api.state.layouts = { 'qa-profile': { pages: { home: { order: [], hidden: ['new_episodes'] } } } }
  open([show('a', episode('a1', ago(1)))])
  await waitFor(() => expect(screen.queryByRole('button', { name: /^New episodes/ })).toBeNull())
})
it('says so when it could not load, and tries again', async () => {
  fail = '/api/episode-library'
  open([show('a', episode('a1', ago(1)))])
  await userEvent.click(bell())
  const again = await within(panel()).findByRole('button', { name: 'Try again' })
  fail = null
  await userEvent.click(again)
  await waitFor(() => expect(lines()).toHaveLength(1))
})
it('shows the poster when an episode has no picture, or one that does not load', async () => {
  open([show('a', episode('a1', ago(1))), show('b', episode('b1', ago(2), 1, { thumbnail: '/still.jpg' }))])
  await userEvent.click(await screen.findByRole('button', { name: 'New episodes, 2 new' }))
  const pictures = () => [...document.querySelectorAll('img')].map(image => image.getAttribute('src'))
  expect(pictures()).toEqual(['/a.jpg', '/still.jpg'])
  act(() => { fireEvent.error(document.querySelectorAll('img')[1]) })
  expect(pictures()).toEqual(['/a.jpg', '/b.jpg'])
})
it('hides what an episode looks like and is called as Settings says, unless it was begun', async () => {
  useDeviceStore.setState({ spoilers: 'titles' })
  open([show('a', episode('a1', ago(1), 1, { thumbnail: '/a1.jpg' })), show('b', episode('b1', ago(2), 1, { thumbnail: '/b1.jpg', position_seconds: 40 })), show('c', episode('c1', ago(3), 1, { thumbnail: '/c1.jpg' }), episode('c2', ago(2.5), 2)), show('d', episode('d1', ago(4), 1, { season: null, episode: null }))])
  await userEvent.click(await screen.findByRole('button', { name: 'New episodes, 4 new' }))
  expect(lines()).toEqual(['Show aS1 E1New', 'Show bS1 E1, Part b1New', 'Show c2 episodesNew', 'Show dEpisodeNew'])
  // The poster of a show gives nothing away.
  expect([...panel().querySelectorAll('[data-spoiler] img')].map(image => image.getAttribute('src'))).toEqual(['/a1.jpg', '/c1.jpg'])
  expect(panel().innerHTML).not.toContain('Part a1')
  act(() => useDeviceStore.setState({ spoilers: 'pictures' }))
  expect(lines()[0]).toBe('Show aS1 E1, Part a1New'); expect(panel().querySelectorAll('[data-spoiler]')).toHaveLength(2)
})
