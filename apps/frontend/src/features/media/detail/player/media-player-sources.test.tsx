import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { StreamPlaybackPage } from '../stream-playback-page'
import { initialLocalPlaybackState, initialPlayerState } from './state'
import { useAutoPlayback } from '@/store/auto-playback'
import { useAppStore } from '@/store/app-store'
import { useDeviceStore } from '@/store/device-store'
import { noteInput } from './still-watching'
import { useSourceHistory } from '@/store/source-history'

const mocks = vi.hoisted(() => ({ request: vi.fn(), options: vi.fn(), update: vi.fn(), time: 42, playing: false, failed: false, problem: {} as object }))
const sources = [{ url: 'https://example.test/1080', title: '1080p H.264', behaviorHints: { bingeGroup: 'release-a' } }, { url: 'https://example.test/720', title: '720p H.264', behaviorHints: { bingeGroup: 'release-a' } }]
vi.mock('@/api/client', () => ({ apiRequest: mocks.request, ApiError: Error }))
vi.mock('@/lib/desktop', () => ({ desktopBridge: () => undefined }))
vi.mock('./use-player-preferences', () => ({ usePlayerPreferences: () => ({ playbackState: initialLocalPlaybackState, updatePlaybackState: mocks.update, resetToDefaults: mocks.update }) }))
vi.mock('./use-web-player', () => ({ useWebPlayer: (options: { source?: string; savedPosition: number; onEnded?: () => void }) => {
  mocks.options(options)
  return { state: { ...initialPlayerState, status: options.source ? mocks.failed && options.source === sources[0].url ? 'error' : 'ready' : 'idle', sourceUrl: options.source, duration: options.source ? 1000 : 0, currentTime: options.source === sources[1].url ? options.savedPosition : mocks.time, playing: mocks.playing, hasVideo: true, hasFrame: Boolean(options.source), ...options.source === sources[0].url ? mocks.problem : {} }, play: mocks.update, pause: mocks.update, seek: mocks.update, setVolume: mocks.update, setAudioTrack: mocks.update, setPlaybackSpeed: mocks.update, toggleMute: mocks.update, toggle: mocks.update }
} }))
// The page loads the player on demand, which can outlast a wait on a busy computer.
beforeAll(() => import('../player'))
beforeEach(() => {
  mocks.time = 42; mocks.playing = false; mocks.failed = false; mocks.problem = {}
  useAutoPlayback.getState().reset()
  mocks.request.mockImplementation(async (path: string, options?: { body?: unknown }) => {
    if (path.includes('playback-settings')) return { settings: null }
    if (path.includes('introdb')) return { enabled: false }
    if (path.includes('/settings/playback')) return { stream_action: 'internal', external_player_template: 'vlc://{url}' }
    if (path.includes('/watch-data/')) return { items: [], media_type: 'movie', media_id: 'film' }
    if (path.includes('/watch-progress')) return { ...(options?.body as object), updated_at: new Date().toISOString() }
    if (path === '/api/addons') return { items: [{ id: 'provider', manifest: { name: 'Provider', resources: ['stream'], types: ['movie', 'series'] } }] }
    if (path.includes('/streams/')) return { responses: [{ addon_id: 'provider', response: { streams: sources } }] }
    if (path.includes('/subtitles/')) return { responses: [] }
    return { items: [] }
  })
})
afterEach(() => { vi.clearAllMocks(); useAutoPlayback.getState().reset(); useDeviceStore.setState({ spoilers: 'off' }); useAppStore.setState({ activeProfileId: null }); useSourceHistory.setState({ reliability: {}, families: {}, familyChoices: {} }); localStorage.clear() })
/** As if nothing had been pressed for this long. */
function idle(hours: number) { vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - hours * 3_600_000 }); noteInput(); vi.useRealTimers() }
const requested = (part: string) => mocks.request.mock.calls.filter(([path]) => path.includes(part)).length
const end = () => act(() => mocks.options.mock.lastCall![0].onEnded())
function show(series = false, more = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const change = vi.fn(), back = vi.fn()
  const target = series ? { mediaType: 'series', mediaId: 'show', videoId: 'one', seriesEpisodes: [{ id: 'one', season: 1, episode: 1, title: 'One', ...more }, { id: 'two', season: 1, episode: 2, title: 'Two', released: '2020-01-01' }], episodeContext: { season: 1, episode: 1, title: 'One' } } : { mediaType: 'movie', mediaId: 'film', videoId: null }
  const view = render(<QueryClientProvider client={client}><StreamPlaybackPage media={{ id: target.mediaId, type: target.mediaType, name: 'Film', raw: {} }} stream={sources[0]} target={target} onBack={back} onPlaybackChange={change} /></QueryClientProvider>)
  return { ...view, change, client, back }
}

it('switches to the requested resolution at the paused position and retains the playback session', async () => {
  const view = show()
  await waitFor(() => expect(mocks.options).toHaveBeenLastCalledWith(expect.objectContaining({ source: sources[0].url })))
  fireEvent.click(screen.getByRole('button', { name: 'Sources' }))
  const quality = await screen.findByRole('combobox', { name: 'Playback quality' })
  await waitFor(() => expect(quality).toBeEnabled())
  fireEvent.change(quality, { target: { value: '720' } })
  await waitFor(() => expect(mocks.options).toHaveBeenLastCalledWith(expect.objectContaining({ source: sources[1].url, savedPosition: 42, watched: false, autoPlay: false })))
  expect(view.change).toHaveBeenCalledWith(expect.objectContaining({ url: sources[1].url }), expect.objectContaining({ mediaId: 'film' }))
  view.unmount(); view.client.clear()
})

it('offers the sources beside the video, with the one playing first and a fix that keeps the place', async () => {
  const view = show()
  await waitFor(() => expect(mocks.options).toHaveBeenLastCalledWith(expect.objectContaining({ source: sources[0].url })))
  const open = screen.getByRole('button', { name: 'Sources' })
  open.focus(); fireEvent.click(open)
  const drawer = within(await screen.findByRole('dialog', { name: 'Sources' }))
  expect(open).toHaveAttribute('aria-expanded', 'true')
  expect(drawer.getByText('Playing now')).toBeInTheDocument()
  // The player beside it is still there to use.
  expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
  await waitFor(() => expect(document.querySelectorAll('[data-source]')).toHaveLength(1))
  expect(drawer.getByRole('button', { name: 'Something else: Next best match' })).toBeInTheDocument()
  expect(drawer.queryByRole('button', { name: /Wrong language|Subtitles/ })).toBeNull()
  fireEvent.click(drawer.getByRole('button', { name: 'Keeps buffering: 720p' }))
  await waitFor(() => expect(mocks.options).toHaveBeenLastCalledWith(expect.objectContaining({ source: sources[1].url, savedPosition: 42, autoPlay: false })))
  expect(screen.queryByRole('dialog', { name: 'Sources' })).toBeNull()
  view.unmount(); view.client.clear()
})

it.each([
  ['failed', { status: 'error', error: "This browser can't decode the sound in this video (Dolby TrueHD)." }],
  ['plays without it', { warning: 'This video has no sound this browser can play.' }],
])('puts No sound first when the sound %s', async (_case, problem) => {
  useAutoPlayback.getState().update({ autoRecover: false })
  const original = mocks.request.getMockImplementation()!
  const heavy = { ...sources[0], title: '1080p TrueHD\n20 GB' }, light = { ...sources[1], title: '720p AAC\n2 GB' }
  mocks.request.mockImplementation((path: string, options?: { body?: unknown }) => path.includes('/streams/') ? Promise.resolve({ responses: [{ addon_id: 'provider', response: { streams: [heavy, light] } }] }) : original(path, options))
  const fixes = async () => {
    const view = show()
    fireEvent.click(await screen.findByRole('button', { name: /^(All s|S)ources$/ }))
    const list = within(await screen.findByRole('region', { name: 'Something wrong?' }))
    await list.findByRole('button', { name: /^No sound: 720p, AAC sound/ })
    const names = list.getAllByRole('button').map(button => button.getAttribute('aria-label') ?? button.textContent)
    view.unmount(); view.client.clear()
    return names
  }
  expect((await fixes())[0]).toMatch(/^Keeps buffering/)
  mocks.problem = problem
  expect((await fixes())[0]).toMatch(/^No sound/)
})

it('keeps the player\'s keys working beside the open sources, but not from inside them', async () => {
  const view = show()
  await waitFor(() => expect(mocks.options).toHaveBeenLastCalledWith(expect.objectContaining({ source: sources[0].url })))
  fireEvent.click(screen.getByRole('button', { name: 'Sources' }))
  const drawer = await screen.findByRole('dialog', { name: 'Sources' })
  mocks.update.mockClear()
  fireEvent.keyDown(drawer, { code: 'KeyK', key: 'k' }); expect(mocks.update).not.toHaveBeenCalled()
  fireEvent.keyDown(document.body, { code: 'KeyK', key: 'k' }); expect(mocks.update).toHaveBeenCalledOnce()
  view.unmount(); view.client.clear()
})

it('starts the next episode with one source, without waiting for every addon', async () => {
  useAutoPlayback.getState().update({ autoplayNext: true, preferredResolution: 1080 })
  mocks.time = 1000
  const hd = { url: 'https://example.test/two-hd', name: '[RD+]', title: '1080p' }, small = { url: 'https://example.test/two-small', name: '[RD+]', title: '720p' }
  const original = mocks.request.getMockImplementation()!, slow = Promise.withResolvers<unknown>(), late = Promise.withResolvers<unknown>()
  mocks.request.mockImplementation((path: string, options?: { body?: unknown }) => {
    if (path === '/api/addons') return Promise.resolve({ items: ['fast', 'slow', 'late'].map(id => ({ id, manifest: { name: id, resources: ['stream'], types: ['series'] } })) })
    if (path.includes('/streams/series/two')) return path.endsWith('fast') ? Promise.resolve({ responses: [{ addon_id: 'fast', response: { streams: [small] } }] }) : path.endsWith('slow') ? slow.promise : late.promise
    return original(path, options)
  })
  const view = show(true); await waitFor(() => expect(requested('/streams/series/one')).toBeGreaterThan(0)); end()
  fireEvent.click(screen.getByRole('button', { name: /now|Play next|Continue/i }))
  await waitFor(() => expect(requested('/streams/series/two')).toBe(3))
  await act(() => new Promise(resolve => setTimeout(resolve, 50)))
  expect(view.change).not.toHaveBeenCalled()
  // The regular save falls due in the same moment. One is enough, and it is for the episode being left.
  mocks.time = 980
  // Everything that was asked for, so the third addon has no say.
  await act(async () => slow.resolve({ responses: [{ addon_id: 'slow', response: { streams: [hd] } }] }))
  await waitFor(() => expect(view.change).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ url: hd.url }), expect.objectContaining({ videoId: 'two' })))
  await act(async () => late.resolve({ responses: [{ addon_id: 'late', response: { streams: [{ ...hd, url: 'https://example.test/two-late' }] } }] }))
  expect(view.change).toHaveBeenCalledOnce()
  const saved = () => mocks.request.mock.calls.filter(([path]) => path === '/api/watch-progress').map(([, options]) => [options.body.video_id, options.body.position_seconds])
  await waitFor(() => expect(view.client.isMutating()).toBe(0))
  expect(saved()).toEqual([['one', 1000], ['one', 980]])
  view.unmount(); view.client.clear()
})

it('prefetches next-episode sources near the end once, without opening another player', async () => {
  useAutoPlayback.getState().update({ autoplayNext: true, prefetchNext: true })
  mocks.time = 900; mocks.playing = true
  const view = show(true)
  await waitFor(() => expect(mocks.request).toHaveBeenCalledWith('/api/streams/series/two?addon_id=provider', expect.objectContaining({ signal: expect.any(AbortSignal) })))
  expect(mocks.request.mock.calls.filter(([path]) => path === '/api/streams/series/two?addon_id=provider')).toHaveLength(1)
  expect(view.change).not.toHaveBeenCalled()
  expect(mocks.options.mock.calls.every(([options]) => !options.source || options.source === sources[0].url)).toBe(true)
  view.unmount(); view.client.clear()
})


it('recovers when a late addon supplies the first alternative after a fast empty response', async () => {
  mocks.failed = true
  const slow = Promise.withResolvers<unknown>()
  const original = mocks.request.getMockImplementation()!
  mocks.request.mockImplementation((path: string, options?: { body?: unknown }) => {
    if (path === '/api/addons') return Promise.resolve({ items: ['fast', 'slow'].map(id => ({ id, manifest: { name: id, resources: ['stream'], types: ['movie'] } })) })
    if (path.endsWith('addon_id=fast')) return Promise.resolve({ responses: [{ addon_id: 'fast', response: { streams: [] } }] })
    if (path.endsWith('addon_id=slow')) return slow.promise
    return original(path, options)
  })
  const view = show()
  await waitFor(() => expect(mocks.request).toHaveBeenCalledWith('/api/streams/movie/film?addon_id=fast', expect.anything()))
  expect(view.change).not.toHaveBeenCalled()
  await act(async () => slow.resolve({ responses: [{ addon_id: 'slow', response: { streams: [sources[1]] } }] }))
  await waitFor(() => expect(view.change).toHaveBeenCalledWith(expect.objectContaining({ url: sources[1].url }), expect.objectContaining({ mediaId: 'film' })))
  view.unmount(); view.client.clear()
})

describe('are you still watching', () => {
  const question = () => screen.queryByRole('alertdialog', { name: 'Are you still watching?' })
  it('takes the place of the countdown, and asks nobody for a stream until it is answered', async () => {
    useAutoPlayback.getState().update({ autoplayNext: true })
    mocks.time = 990; mocks.playing = true; idle(4)
    const view = show(true)
    await waitFor(() => expect(requested('/streams/series/one')).toBe(1))
    expect(question()).toBeNull()
    mocks.time = 1000; mocks.playing = false; end()
    expect(question()).toHaveAccessibleDescription('Next: S1 E2, Two')
    expect(screen.queryByRole('region', { name: 'Up next' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull()
    // Coming back to the window refetches what is stale. Not this.
    await act(() => view.client.invalidateQueries({ refetchType: 'none' }))
    act(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')) })
    await act(() => new Promise(resolve => setTimeout(resolve, 50)))
    expect(requested('/streams/')).toBe(1); expect(view.change).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Keep watching' }))
    await waitFor(() => expect(view.change).toHaveBeenCalledWith(expect.objectContaining({ url: sources[0].url }), expect.objectContaining({ videoId: 'two' })))
    expect(requested('/streams/series/two')).toBe(1)
    view.unmount(); view.client.clear()
  })
  it('goes back to the show', async () => {
    useAutoPlayback.getState().update({ autoplayNext: true }); mocks.time = 1000; idle(4)
    const view = show(true); await waitFor(() => expect(requested('/streams/series/one')).toBe(1)); end()
    fireEvent.click(screen.getByRole('button', { name: 'Back to the show' }))
    expect(view.back).toHaveBeenCalledOnce(); expect(requested('/streams/series/two')).toBe(0)
    view.unmount(); view.client.clear()
  })
  it('does not cover the credits when the countdown would have started before the end', async () => {
    useAutoPlayback.getState().update({ autoplayNext: true, nextEpisodeLeadSeconds: 120 })
    mocks.time = 950; mocks.playing = true; idle(4)
    const view = show(true); await waitFor(() => expect(requested('/streams/series/one')).toBe(1))
    expect(question()).toBeNull(); expect(screen.queryByRole('region', { name: 'Up next' })).toBeNull()
    end(); expect(question()).not.toBeNull()
    view.unmount(); view.client.clear()
  })
  it.each([['the setting is off', { askStillWatching: false }, 9], ['someone was just there', {}, 0]])('leaves the countdown and early search alone when %s', async (_, setting, hours) => {
    useAutoPlayback.getState().update({ autoplayNext: true, ...setting })
    mocks.time = 990; mocks.playing = true; idle(hours)
    const view = show(true); await waitFor(() => expect(requested('/streams/series/two')).toBe(1)); end()
    expect(question()).toBeNull(); expect(screen.getByRole('region', { name: 'Up next' })).toHaveTextContent('Playing in 10 seconds')
    view.unmount(); view.client.clear()
  })
  it('asks after a countdown that the computer slept through', async () => {
    useAutoPlayback.getState().update({ autoplayNext: true, countdownSeconds: 3, prefetchNext: false }); mocks.time = 1000
    const view = show(true); await waitFor(() => expect(requested('/streams/series/one')).toBe(1)); end()
    expect(screen.getByRole('region', { name: 'Up next' })).toBeInTheDocument()
    idle(8)
    await waitFor(() => expect(question()).not.toBeNull(), { timeout: 5000 })
    expect(requested('/streams/series/two')).toBe(0)
    view.unmount(); view.client.clear()
  })
})

it('waits with the next episode while the timeline is held', async () => {
  vi.spyOn(HTMLElement.prototype, 'setPointerCapture').mockReturnValue()
  useAutoPlayback.getState().update({ autoplayNext: true }); mocks.time = 990; mocks.playing = true; idle(0)
  const view = show(true); await waitFor(() => expect(requested('/streams/series/one')).toBe(1))
  const card = () => screen.getByRole('region', { name: 'Up next' }), timeline = await screen.findByRole('slider', { name: 'Seek Film' })
  end()
  expect(card()).toHaveTextContent('Playing in 10 seconds')
  fireEvent.pointerDown(timeline, { pointerId: 1, buttons: 1 }); expect(card()).toHaveTextContent('Countdown paused')
  fireEvent.pointerCancel(timeline, { pointerId: 1 }); expect(card()).toHaveTextContent('Playing in 10 seconds')
  view.unmount(); view.client.clear(); vi.restoreAllMocks()
})

it('hides the titles of unwatched episodes in the player, its episodes, the next one and the question', async () => {
  useDeviceStore.setState({ spoilers: 'titles' }); useAutoPlayback.getState().update({ autoplayNext: true }); mocks.time = 1000; idle(0)
  const view = show(true), titles = () => document.body.innerHTML.match(/\b(One|Two)\b/g)
  await waitFor(() => expect(requested('/streams/series/one')).toBe(1))
  fireEvent.click(await screen.findByRole('button', { name: 'Choose episode' }))
  const sheet = await screen.findByRole('dialog', { name: 'Episodes' })
  expect(within(sheet).getByText('Episode 1')).toBeInTheDocument(); expect(within(sheet).getByText('Episode 2')).toBeInTheDocument(); expect(titles()).toBeNull()
  fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
  end(); expect(screen.getByRole('region', { name: 'Up next' })).toHaveTextContent('Episode 2'); expect(titles()).toBeNull()
  view.unmount(); view.client.clear()
  idle(4)
  const later = show(true); await waitFor(() => expect(requested('/streams/series/one')).toBe(2)); end()
  expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription('Next: S1 E2'); expect(titles()).toBeNull()
  later.unmount(); later.client.clear()
})

it('shows the title of an episode that was watched under the id another addon gives it', async () => {
  useDeviceStore.setState({ spoilers: 'titles' })
  const reply = mocks.request.getMockImplementation()!
  mocks.request.mockImplementation(async (path: string, options?: object) => path.includes('/watch-data/') ? { media_type: 'series', media_id: 'show', items: [{ media_type: 'series', media_id: 'show', video_id: 'other-one', watched: true, position_seconds: 0, duration_seconds: null }] } : reply(path, options))
  const view = show(true, { videoIds: ['one', 'other-one'] })
  await waitFor(() => expect(screen.getByText(/· One$/)).toBeInTheDocument())
  view.unmount(); view.client.clear()
})
