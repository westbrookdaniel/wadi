import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { MediaPreview, WatchState } from '@/api/types'
import { useAppStore } from '@/store/app-store'
import { useDeviceStore } from '@/store/device-store'

import { defaultSeason, parseSeasonValue, seasonLabel, uniqueSeasons } from './episode-labels'
import { SeriesDetailPage } from './series-detail'
import { saveLastSeason, seasonToSearchParam } from './series-url-state'

const request = vi.fn()
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => request(...args), ApiError: class extends Error {} }))

const episode = (season: number | null, number: number, more = {}) => ({ id: `s${season}e${number}`, title: `Part ${number}`, season, episode: number, released: '2024-01-01', ...more })
const videos = [episode(1, 1), episode(1, 2), episode(2, 1), episode(2, 2), episode(2, 3), episode(2, 4), episode(0, 1)]
const show = (list: unknown[] = videos, raw = {}): MediaPreview => ({ id: 'show', type: 'series', name: 'Paper Trail', raw: { videos: list, runtime: '47 min', ...raw } })
const watched = (video: string, minutesAgo = 1, more = {}): WatchState => ({ media_type: 'series', media_id: 'show', video_id: video, watched: true, position_seconds: 0, duration_seconds: null, updated_at: new Date(Date.now() - minutesAgo * 60000).toISOString(), ...more })

/** `watch` is what was watched, or a promise for it. */
function answer({ watch = [], episodes, addons = [] }: { watch?: WatchState[] | Promise<unknown>; episodes?: unknown; addons?: unknown[] } = {}) {
  const saved: WatchState[] = []
  request.mockImplementation(async (path: string, options?: { body: WatchState }) => {
    if (path === '/api/watch-state') { saved.push(watched(options!.body.video_id!, 0, options!.body)); return saved.at(-1) }
    if (path.startsWith('/api/watch-data/')) return Array.isArray(watch) ? { media_type: 'series', media_id: 'show', items: [...watch, ...saved] } : watch
    if (path.startsWith('/api/episodes/')) return episodes ?? { media_type: 'series', media_id: 'show', stale: true, items: [], sources: [] }
    if (path === '/api/addons') return { items: addons }
    return { items: [], responses: [] }
  })
}
type Props = Partial<Parameters<typeof SeriesDetailPage>[0]>
/** Holds what is chosen, as the page's address does. */
function Address(props: Parameters<typeof SeriesDetailPage>[0]) {
  const [chosen, setChosen] = useState<Partial<Props>>({})
  return <SeriesDetailPage {...props} {...chosen} onSelectionChange={next => { props.onSelectionChange?.(next); setChosen({ preferredSeason: seasonToSearchParam(next.season), preferredVideoId: next.episodeId }) }} />
}
function open(props: Props = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const page = (more: Props = {}) => <QueryClientProvider client={client}><Address media={show()} onBack={() => {}} onPlay={() => {}} {...props} {...more} /></QueryClientProvider>
  const view = render(page())
  return { ...view, again: (more: Props) => view.rerender(page(more)) }
}
const tab = (name: string) => screen.findByRole('tab', { name })
const rows = () => screen.getAllByRole('listitem').map(row => row.querySelector('.episode-name')?.textContent)
const row = (name: string) => screen.getByText(name).closest('li')!
const current = () => document.querySelector('[data-current] .episode-name')?.textContent
const phone = () => vi.spyOn(window, 'matchMedia').mockImplementation(query => ({ matches: query.includes('max-width: 800px'), addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList)

beforeEach(() => { window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList; useAppStore.setState({ activeProfileId: 'profile' }); answer() })
afterEach(() => { cleanup(); vi.restoreAllMocks(); request.mockReset(); localStorage.clear(); useAppStore.setState({ activeProfileId: null }); useDeviceStore.setState({ spoilers: 'off' }) })

describe('seasons', () => {
  it('come in order, with the specials last', () => {
    const seasons = uniqueSeasons([2, 0, null, 1].map((season, index) => ({ id: String(index), title: '', season, episode: 1 })))
    expect(seasons.map(seasonLabel)).toEqual(['Season 1', 'Season 2', 'Extras', 'Specials'])
    expect(seasons.map(seasonToSearchParam).map(parseSeasonValue)).toEqual(seasons)
    expect(defaultSeason([0, 1, 2])).toBe(1); expect(defaultSeason([0, null])).toBe(0)
  })
  it('are tabs, moved between with the arrow keys and kept in the address', async () => {
    const onSelectionChange = vi.fn(), user = userEvent.setup()
    open({ onSelectionChange })
    expect(await tab('Season 1')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getAllByRole('tab').map(item => item.textContent)).toEqual(['Season 1', 'Season 2', 'Specials'])
    await user.click(await tab('Season 1')); await user.keyboard('{ArrowRight}')
    expect(await tab('Season 2')).toHaveFocus(); expect(rows()).toEqual(['Episode 1', 'Episode 2', 'Episode 3', 'Episode 4'].map((_, index) => `${index + 1}. Part ${index + 1}`))
    expect(onSelectionChange).toHaveBeenLastCalledWith({ season: 2, episodeId: null })
    await user.keyboard('{End}'); expect(await tab('Specials')).toHaveAttribute('aria-selected', 'true')
  })
  it('need no tabs when there is one', async () => {
    const view = open({ media: show([episode(3, 1)]) })
    expect(await screen.findByRole('heading', { name: 'Season 3' })).toBeInTheDocument(); expect(screen.queryByRole('tab')).toBeNull()
    view.unmount()
    open({ media: show([{ id: 'loose', title: 'Loose page' }]) })
    expect(await screen.findByText('Loose page')).toBeInTheDocument(); expect(screen.getByRole('heading', { name: 'Episodes' })).toBeInTheDocument()
  })
})

describe('where it opens', () => {
  it('is the episode the viewer is up to, with that one marked', async () => {
    saveLastSeason('profile', 'show', 1)
    answer({ watch: [watched('s1e2', 9), watched('s2e1', 5)] })
    open()
    expect(await tab('Season 2')).toHaveAttribute('aria-selected', 'true')
    expect(current()).toBe('2. Part 2'); expect(screen.getByRole('button', { current: true })).toHaveTextContent('2. Part 2')
  })
  it('is what a link says, whatever was watched', async () => {
    answer({ watch: [watched('s2e1')] })
    const view = open({ preferredSeason: '1' })
    expect(await tab('Season 1')).toHaveAttribute('aria-selected', 'true')
    view.unmount()
    open({ preferredVideoId: 's1e2' })
    expect(await screen.findByRole('complementary', { name: 'Available sources' })).toBeInTheDocument(); expect(screen.getByRole('heading', { name: '2. Part 2' })).toBeInTheDocument()
  })
  it('is the season last looked at when nothing was watched, else the first', async () => {
    const user = userEvent.setup(), view = open()
    await user.click(await tab('Season 2')); view.unmount()
    const next = open(); expect(await tab('Season 2')).toHaveAttribute('aria-selected', 'true'); next.unmount()
    open({ media: { ...show(), id: 'another' } }); expect(await tab('Season 1')).toHaveAttribute('aria-selected', 'true')
  })
  describe('when what was watched is slow to arrive', () => {
    const slow = async (props: Props = {}) => {
      let arrive!: (value: unknown) => void
      answer({ watch: new Promise(resolve => { arrive = resolve }) })
      open(props)
      expect(screen.getByRole('status', { name: 'Loading episodes' })).toBeInTheDocument()
      expect(await screen.findByRole('tab', { name: 'Season 1' }, { timeout: 2000 })).toHaveAttribute('aria-selected', 'true')
      return (...items: WatchState[]) => act(async () => arrive({ media_type: 'series', media_id: 'show', items }))
    }
    it('opens on a guess after a moment, and puts it right for someone who only looked', async () => {
      const arrive = await slow()
      fireEvent.pointerMove(screen.getByRole('heading', { name: 'Paper Trail' }), { movementX: 4 })
      await arrive(watched('s2e1'))
      expect(await tab('Season 2')).toHaveAttribute('aria-selected', 'true'); expect(current()).toBe('2. Part 2')
    })
    it.each([
      ['scrolling', () => fireEvent.wheel(document.body)], ['a key', () => fireEvent.keyDown(document.body, { key: 'Tab' })], ['a press', () => fireEvent.pointerDown(document.body)],
      ['pointing at an episode', () => fireEvent.pointerMove(screen.getByText('1. Part 1'), { movementX: 4 })],
    ])('leaves the page alone after %s', async (_, touch) => {
      const arrive = await slow(); touch()
      await arrive(watched('s2e1'))
      expect(await tab('Season 1')).toHaveAttribute('aria-selected', 'true')
    })
    it('moves nobody a second time', async () => {
      const arrive = await slow(); await arrive(watched('s2e1')); await waitFor(() => expect(current()).toBe('2. Part 2'))
      // Such as from another device.
      answer({ watch: [watched('s1e1', -1)] })
      await userEvent.click(within(row('2. Part 2')).getByRole('button', { name: /^Watched/ }))
      await waitFor(() => expect(current()).toBeUndefined()); expect(await tab('Season 2')).toHaveAttribute('aria-selected', 'true')
    })
  })
  it('on a phone starts the list there, with the ones before a press away', async () => {
    phone(); answer({ watch: [watched('s2e3')] })
    open()
    await tab('Season 2'); expect(rows()).toEqual([undefined, '4. Part 4'])
    await userEvent.click(screen.getByRole('button', { name: 'Show the 3 episodes before' }))
    expect(rows()).toHaveLength(4); expect(screen.getByRole('button', { name: /^1\. Part 1/ })).toHaveFocus()
  })
})

describe('an episode', () => {
  it('has one line: its length, what is left, or when it comes out', async () => {
    const soon = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
    answer({ watch: [watched('s1e1', 9, { duration_seconds: 2640 }), watched('s1e2', 5, { watched: false, position_seconds: 1740, duration_seconds: 2820 })] })
    open({ media: show([episode(1, 1), episode(1, 2), episode(1, 3), episode(1, 4, { released: '2999-05-04' }), episode(1, 5, { released: soon })]) })
    await screen.findByText('1. Part 1')
    expect(['1', '2', '3'].map(number => row(`${number}. Part ${number}`).querySelector('.episode-line')?.textContent)).toEqual(['44 min', '18 min left', '47 min'])
    expect(row('1. Part 1')).toHaveAttribute('data-watched'); expect(row('2. Part 2').querySelector('.episode-bar > span')).toHaveAttribute('style', expect.stringContaining('width: 61.7'))
    expect(row('4. Part 4').querySelector('.episode-line')).toHaveTextContent('2999'); expect(row('5. Part 5')).toHaveAttribute('data-soon')
  })
  it('is ticked and unticked from its row, which keeps the focus and the season', async () => {
    answer({ watch: [watched('s1e2')] })
    open()
    await tab('Season 2'); expect(current()).toBe('1. Part 1')
    const tick = within(row('1. Part 1')).getByRole('button', { name: 'Watched: 1. Part 1' })
    expect(tick).toHaveAttribute('aria-pressed', 'false')
    tick.focus(); await userEvent.keyboard('{Enter}')
    expect(tick).toHaveAttribute('aria-pressed', 'true'); expect(tick).toHaveFocus()
    expect(request).toHaveBeenCalledWith('/api/watch-state', expect.objectContaining({ body: expect.objectContaining({ video_id: 's2e1', watched: true }) }))
  })
  it('says why it could not be ticked, on its own row', async () => {
    open(); await tab('Season 1')
    request.mockImplementation(async (path: string) => { if (path === '/api/watch-state') throw new Error('You’re offline'); return { items: [] } })
    await userEvent.click(within(row('2. Part 2')).getByRole('button', { name: /^Watched/ }))
    expect(await within(row('2. Part 2')).findByRole('alert')).toHaveTextContent('You’re offline')
  })
  it('opens its sources over the list, and Back returns to it', async () => {
    const onSelectionChange = vi.fn(), user = userEvent.setup()
    open({ onSelectionChange })
    await user.click(await tab('Season 2'))
    const list = document.querySelector('.episode-list')!; list.scrollTop = 120
    await user.click(screen.getByRole('button', { name: /^3\. Part 3/ }))
    expect(onSelectionChange).toHaveBeenLastCalledWith({ season: 2, episodeId: 's2e3' })
    const back = screen.getByRole('button', { name: 'Back to episodes' })
    expect(back).toHaveFocus(); expect(list.closest('[inert]')).not.toBeNull(); expect(screen.getByRole('heading', { name: '3. Part 3' })).toBeInTheDocument()
    await user.keyboard('{Enter}')
    expect(onSelectionChange).toHaveBeenLastCalledWith({ season: 2, episodeId: null })
    expect(screen.getByRole('button', { name: /^3\. Part 3/ })).toHaveFocus(); expect(document.querySelector('.episode-list')).toBe(list); expect(list.scrollTop).toBe(120); expect(list.closest('[inert]')).toBeNull()
    // Its sources are gone once they have slid away.
    await waitFor(() => expect(screen.queryByRole('heading', { name: '3. Part 3' })).toBeNull())
  })
  it('stays open when it is opened again before it slid away', async () => {
    const user = userEvent.setup(); open()
    const first = () => screen.getByRole('button', { name: /^1\. Part 1/ })
    await tab('Season 1'); await user.click(first()); await user.click(screen.getByRole('button', { name: 'Back to episodes' })); await user.click(first())
    await act(() => new Promise(resolve => setTimeout(resolve, 320)))
    expect(screen.getByRole('button', { name: 'Back to episodes' })).toHaveFocus()
  })
  it('on a phone puts the page back where it was', async () => {
    phone(); const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(((to: ScrollToOptions) => { Object.defineProperty(window, 'scrollY', { configurable: true, value: to.top }) }) as typeof window.scrollTo)
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 900 })
    open(); await tab('Season 1')
    vi.spyOn(document.querySelector('.title-slide')!, 'getBoundingClientRect').mockReturnValue({ top: -400 } as DOMRect)
    await userEvent.click(screen.getByRole('button', { name: /^2\. Part 2/ })); expect(scrollTo).toHaveBeenLastCalledWith({ top: 500, behavior: 'instant' })
    await userEvent.click(screen.getByRole('button', { name: 'Back to episodes' })); expect(scrollTo).toHaveBeenLastCalledWith({ top: 900, behavior: 'instant' })
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 })
  })
  it('on a phone keeps its place in the list when several addons’ episodes are joined', async () => {
    phone()
    let arrive!: (value: unknown) => void
    answer({ watch: [watched('s1e2')], episodes: new Promise(resolve => { arrive = resolve }) })
    open({ media: show([1, 2, 3, 4].map(number => episode(1, number))) })
    expect(await screen.findByText('3. Part 3')).toBeInTheDocument(); expect(rows()).toHaveLength(3)
    await act(async () => arrive({ media_type: 'series', media_id: 'show', stale: false, sources: [], items: [1, 2, 3, 4].map(number => ({ id: `a:${number}`, videoIds: [`a:${number}`, `s1e${number}`], addonIds: ['a', 'b'], title: `Joined ${number}`, season: 1, episode: number, releasePrecision: 'unknown', releaseState: 'unknown', releaseConflicting: false, watched: false, position_seconds: 0 })) }))
    expect(await screen.findByText('3. Joined 3')).toBeInTheDocument(); expect(rows()).toEqual([undefined, '3. Joined 3', '4. Joined 4'])
  })
  it('keeps the id a link came with after several addons’ episodes were joined', async () => {
    answer({
      episodes: { media_type: 'series', media_id: 'show', stale: false, sources: [], items: [{ id: 'a:2:1', videoIds: ['a:2:1', 'b:2:1'], addonIds: ['a', 'b'], title: 'Joined', season: 2, episode: 1, releasePrecision: 'unknown', releaseState: 'unknown', releaseConflicting: false, watched: false, position_seconds: 0 }] },
      addons: [{ id: 'b', manifest: { name: 'Beacon', resources: ['stream'], types: ['series'] } }],
    })
    open({ preferredVideoId: 'b:2:1' })
    await waitFor(() => expect(request).toHaveBeenCalledWith('/api/streams/series/b%3A2%3A1?addon_id=b', expect.anything()))
    expect(await screen.findByRole('heading', { name: '1. Joined' })).toBeInTheDocument()
  })
})

describe('without episodes', () => {
  it('says it is loading until the details are in', async () => {
    const view = open({ media: show([]), detailsLoading: true })
    expect(screen.getByRole('heading', { name: 'Paper Trail' })).toBeInTheDocument(); expect(screen.getByRole('status', { name: 'Loading episodes' })).toBeInTheDocument()
    view.again({ media: show(), detailsLoading: false })
    expect(await screen.findByText('1. Part 1')).toBeInTheDocument(); expect(screen.queryByRole('status', { name: 'Loading episodes' })).toBeNull()
  })
  it('explains a failure and tries again', async () => {
    request.mockRejectedValue(new Error('Offline'))
    open({ media: show([]) })
    expect(await screen.findByText('Could not load episodes. Offline')).toBeInTheDocument()
    answer({ episodes: { media_type: 'series', media_id: 'show', stale: false, sources: [], items: [] } })
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('No episodes found for this series.')).toBeInTheDocument()
  })
  it('still shows them when what was watched cannot be loaded', async () => {
    answer({ watch: Promise.reject(new Error('Not now')) })
    open()
    expect(await screen.findByText('1. Part 1')).toBeInTheDocument(); expect(screen.getByRole('alert')).toHaveTextContent('Not now')
    expect(within(row('1. Part 1')).getByRole('button', { name: /^Watched/, hidden: true })).toBeDisabled()
  })
})

describe('hidden spoilers', () => {
  const list = [episode(1, 1), episode(1, 2), episode(1, 3)].map((item, index) => ({ ...item, title: `Secret ${index + 1}`, overview: `Told ${index + 1}`, thumbnail: `/still-${index + 1}.jpg` }))
  const hidden = () => [...document.querySelectorAll('li')].map(item => item.querySelector('[data-spoiler]') !== null)
  const watch = [watched('s1e1', 9), watched('s1e2', 5, { watched: false, position_seconds: 300, duration_seconds: 2800 })]
  it('are the pictures of episodes nobody has begun, and with titles also their names', async () => {
    useDeviceStore.setState({ spoilers: 'pictures' }); answer({ watch })
    open({ media: show(list) })
    await waitFor(() => expect(hidden()).toEqual([false, false, true]))
    expect(rows()).toEqual(['1. Secret 1', '2. Secret 2', '3. Secret 3'])
    act(() => useDeviceStore.setState({ spoilers: 'titles' }))
    expect(rows()).toEqual(['1. Secret 1', '2. Secret 2', 'Episode 3'])
    expect(document.body.innerHTML).not.toMatch(/Secret 3|Told 3/)
  })
  it('are shown as soon as an episode is ticked', async () => {
    useDeviceStore.setState({ spoilers: 'titles' }); answer({ watch })
    open({ media: show(list) })
    await waitFor(() => expect(hidden()).toEqual([false, false, true]))
    await userEvent.click(within(row('Episode 3')).getByRole('button', { name: /watched/i }))
    await waitFor(() => expect(rows()?.[2]).toBe('3. Secret 3')); expect(hidden()[2]).toBe(false)
  })
  it('do not flicker back when one that was begun is unticked', async () => {
    useDeviceStore.setState({ spoilers: 'titles' }); answer({ watch: [watched('s1e1', 9), watched('s1e2', 5, { position_seconds: 300, duration_seconds: 2800 })] })
    const reply = request.getMockImplementation()!; request.mockImplementation((path: string, ...rest: unknown[]) => path === '/api/watch-state' ? new Promise(() => {}) : reply(path, ...rest))
    open({ media: show(list) })
    await waitFor(() => expect(hidden()).toEqual([false, false, true]))
    await userEvent.click(within(row('1. Secret 1')).getByRole('button', { name: /watched/i })); await userEvent.click(within(row('2. Secret 2')).getByRole('button', { name: /watched/i }))
    await waitFor(() => expect(rows()).toEqual(['Episode 1', '2. Secret 2', 'Episode 3'])); expect(hidden()).toEqual([true, false, true])
  })
  it('stay hidden until it is known what was watched', async () => {
    useDeviceStore.setState({ spoilers: 'titles' }); answer({ watch: new Promise(() => {}) })
    open({ media: show(list) })
    await tab('Season 1').catch(() => null)
    expect(rows()).toEqual(['Episode 1', 'Episode 2', 'Episode 3']); expect(hidden()).toEqual([true, true, true])
  })
})
