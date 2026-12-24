import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StreamPlaybackPage } from '../stream-playback-page'
import type { PlaybackTarget } from '../types'
import { useAppStore } from '@/store/app-store'
import type { DesktopBridge } from '@/lib/desktop'
import { useSourceHistory } from '@/store/source-history'
import { ChannelPlaybackContext, type ChannelPlayer } from './channel-playback'
import { MediaPlayerPage } from './media-player-page'
import { fakeFullscreen } from '@/test/fullscreen'

// The real page, opening screen, recovery and desktop session hook. Only the API, the desktop
// bridge and the browser's media decoder are replaced, each held until a test lets it go.
type Start = { id: string; url: string; position: number; audio: string | null }
const mocks = vi.hoisted(() => ({
  request: vi.fn(), starts: [] as Start[], draw: vi.fn(), action: 'internal',
  chunk: Promise.withResolvers<void>(), preferences: Promise.withResolvers<void>(), watch: Promise.withResolvers<void>(),
  start: (async () => {}) as (input: Start) => Promise<unknown>,
}))
vi.mock('../player', async () => { await mocks.chunk.promise; return import('./media-player-page') })
vi.mock('@/api/client', () => ({ apiRequest: mocks.request, ApiError: Error }))
vi.mock('../chromecast', () => ({ getChromecastTransport: () => ({ setOptions: async () => {}, getCastState: () => 'disconnected', on() {}, off() {}, sendMessage: async () => {} }) }))
vi.mock('hls.js', () => ({ default: class {
  static Events = { MANIFEST_PARSED: 'ready', ERROR: 'error' }
  listeners = new Map<string, () => void>()
  on(event: string, callback: () => void) { this.listeners.set(event, callback) }
  loadSource() {}
  attachMedia() { queueMicrotask(() => this.listeners.get('ready')?.()) }
  destroy() {}
} }))
vi.mock('mediabunny', () => ({ ALL_FORMATS: [], UrlSource: class {}, Input: class {}, CanvasSink: class {}, AudioBufferSink: class {} }))

const streams = [
  { url: 'https://example.invalid/one.mkv', name: 'MediaFusion', title: 'Film 2160p DV', addon_id: 'mf' },
  { url: 'https://example.invalid/two.mkv', name: 'Comet', title: 'Film 2160p HDR10', addon_id: 'comet' },
]
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); mocks.starts = []; mocks.draw.mockClear(); mocks.action = 'internal'
  mocks.preferences = Promise.withResolvers(); mocks.watch = Promise.withResolvers(); mocks.start = async () => {}
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  useAppStore.setState({ activeProfileId: 'opening-profile' })
  const media = HTMLMediaElement.prototype, paused = new WeakMap<HTMLMediaElement, boolean>()
  vi.spyOn(media, 'paused', 'get').mockImplementation(function(this: HTMLMediaElement) { return paused.get(this) ?? true })
  vi.spyOn(media, 'play').mockImplementation(async function(this: HTMLMediaElement) { paused.set(this, false); this.dispatchEvent(new Event('play')); this.dispatchEvent(new Event('playing')) })
  vi.spyOn(media, 'pause').mockImplementation(function(this: HTMLMediaElement) { paused.set(this, true) })
  vi.spyOn(media, 'load').mockImplementation(() => {})
  vi.spyOn(media, 'readyState', 'get').mockReturnValue(4)
  vi.spyOn(media, 'buffered', 'get').mockReturnValue({ length: 0, start: () => 0, end: () => 0 })
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(640)
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(360)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: mocks.draw } as never)
  mocks.request.mockImplementation(async (url: string) => {
    if (url.startsWith('/api/watch-data')) {
      await mocks.watch.promise
      return { media_type: 'series', media_id: 'show', items: [{ media_type: 'series', media_id: 'show', video_id: 'one', watched: false, position_seconds: 60, duration_seconds: 180, updated_at: '2030-01-01T00:00:00Z' }] }
    }
    if (url.includes('playback-settings')) return { settings: null }
    if (url.includes('settings/playback')) { await mocks.preferences.promise; return { stream_action: mocks.action, external_player_template: 'vlc://{url}' } }
    if (url.includes('introdb')) return { enabled: false }
    if (url.includes('subtitles')) return { responses: [] }
    if (url.includes('player-')) return {}
    if (url === '/api/addons') return { items: [['mf', 'MediaFusion'], ['comet', 'Comet']].map(([id, name]) => ({ id, manifest: { name, resources: ['stream'], types: ['movie', 'series'] } })) }
    const addon = /streams\/.*addon_id=(\w+)/.exec(url)?.[1]
    if (addon) return { responses: [{ addon_id: addon, response: { streams: streams.filter(stream => stream.addon_id === addon) } }] }
    return { items: [] }
  })
  window.wadiDesktop = { media: async (action, payload) => {
    if (action === 'resource') return (payload as { url: string }).url
    if (action !== 'start') return { error: null }
    const input = payload as Start
    mocks.starts.push(input)
    await mocks.start(input)
    return { id: input.id, url: 'http://127.0.0.1/session/index.m3u8', duration: 180, offset: input.position, mode: 'audio', hasVideo: true, hasAudio: true, selectedAudioTrackId: input.audio ?? '1',
      audioTracks: [{ id: '1', label: 'English audio', language: 'eng' }, { id: '2', label: 'Japanese audio', language: 'jpn' }] }
  } } as DesktopBridge
})
afterEach(() => { delete window.wadiDesktop; vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear(); useAppStore.setState({ activeProfileId: null }) })

const episode = (videoId: string, number: number): PlaybackTarget => ({ mediaType: 'series', mediaId: 'show', videoId, seriesEpisodes: [], episodeContext: { season: 2, episode: number, title: `Part ${videoId}` } })
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const page = (target: PlaybackTarget) => <QueryClientProvider client={client}><StreamPlaybackPage media={{ id: 'show', type: 'series', name: 'The Long Tide', raw: { background: 'https://example.invalid/art.jpg' } }} target={target} stream={streams[0]} onBack={() => {}} /></QueryClientProvider>
  const view = render(page(episode('one', 1)))
  return { unmount: view.unmount, goTo: (target: PlaybackTarget) => view.rerender(page(target)), close() { view.unmount(); client.clear() } }
}
const opening = () => document.querySelector<HTMLElement>('.opening-screen')
const frozen = () => document.querySelector<HTMLCanvasElement>('[data-frozen-frame]')!
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise(done => setTimeout(done)) })
async function play() {
  mocks.chunk.resolve(); mocks.preferences.resolve(); mocks.watch.resolve()
  const view = show()
  await screen.findByRole('button', { name: 'Pause' })
  await waitFor(() => expect(opening()).toBeNull())
  return view
}
/** Holds every later start until released, as a real seek or track change does. */
function holdStarts() {
  const held = Promise.withResolvers<void>()
  mocks.start = () => held.promise
  return held
}

it('keeps one opening screen from the first render to the first frame', async () => {
  const session = holdStarts()
  const view = show()
  const screenElement = opening(), art = screenElement?.querySelector('.opening-backdrop img')
  expect(screenElement).toBeInTheDocument()
  const sameScreen = () => { expect(opening()).toBe(screenElement); expect(opening()?.querySelector('.opening-backdrop img')).toBe(art); expect(document.querySelectorAll('.opening-screen')).toHaveLength(1) }
  // Until Wadi knows it is the player, nothing on screen promises playback.
  expect(document.querySelector('.opening-source')).toBeNull()

  await act(async () => mocks.preferences.resolve())
  await screen.findByRole('button', { name: /4K Dolby Vision from MediaFusion, Change source/ })
  expect(document.querySelector('video')).toBeNull()
  sameScreen()

  await act(async () => mocks.chunk.resolve())
  await waitFor(() => expect(document.querySelector('video')).toBeInTheDocument())
  expect(mocks.starts).toHaveLength(0)
  sameScreen()

  await act(async () => mocks.watch.resolve())
  await waitFor(() => expect(mocks.starts).toHaveLength(1))
  expect(mocks.starts[0].position).toBe(60)
  expect(screenElement).toHaveTextContent('1:00')
  expect(document.querySelector('.player-chrome')).toBeNull()
  sameScreen()

  await act(async () => session.resolve())
  await screen.findByRole('button', { name: 'Pause' })
  expect(opening()).toBe(screenElement)
  expect(screenElement).toHaveAttribute('data-open', 'false')
  await waitFor(() => expect(opening()).toBeNull())
  view.close()
})

it('keeps the last frame visible through a desktop seek, then clears it', async () => {
  const view = await play()
  const seek = holdStarts()
  fireEvent.keyDown(window, { code: 'ArrowRight' })
  await waitFor(() => expect(mocks.starts).toHaveLength(2))
  expect(opening()).toBeNull()
  expect(mocks.draw).toHaveBeenCalled()
  expect(frozen()).toBeVisible()
  expect(screen.getByRole('status', { name: 'Loading stream' })).toHaveClass('player-waiting')
  expect(document.querySelector('.player-chrome')).toBeInTheDocument()
  await act(async () => seek.resolve())
  await waitFor(() => expect(frozen()).not.toBeVisible())
  expect(document.querySelector('.player-waiting')).toBeNull()
  view.close()
})

it('keeps the last frame visible through a desktop audio change', async () => {
  const view = await play()
  const change = holdStarts()
  fireEvent.click(screen.getByRole('button', { name: /^Audio & subtitles/ }))
  fireEvent.click(await screen.findByRole('button', { name: 'Japanese' }))
  await waitFor(() => expect(mocks.starts.at(-1)?.audio).toBe('2'))
  expect(opening()).toBeNull()
  expect(frozen()).toBeVisible()
  await act(async () => change.resolve())
  await waitFor(() => expect(frozen()).not.toBeVisible())
  view.close()
})

it('drops the frozen frame for a new episode, which opens afresh', async () => {
  const view = await play()
  holdStarts()
  fireEvent.keyDown(window, { code: 'ArrowRight' })
  await waitFor(() => expect(frozen()).toBeVisible())
  view.goTo(episode('two', 2))
  await waitFor(() => expect(opening()).toHaveTextContent('Part two'))
  expect(opening()).toHaveAttribute('data-open', 'true')
  await settle()
  expect(frozen()).not.toBeVisible()
  view.unmount()
  expect(document.querySelector('canvas')).toBeNull()
  view.close()
})

it('says which source failed and why while it opens the next one', async () => {
  mocks.chunk.resolve(); mocks.preferences.resolve(); mocks.watch.resolve()
  const second = Promise.withResolvers<void>()
  mocks.start = input => input.url === streams[0].url ? Promise.reject(new Error('The provider took too long to respond.')) : second.promise
  const view = show()
  const first = opening()
  // Shown at once: the usual quiet start does not apply to a recovery.
  await waitFor(() => expect(screen.getByRole('status', { name: 'Loading stream' })).toHaveTextContent("MediaFusion didn't respond, so we're trying Comet"))
  expect(opening()).toBe(first)
  expect(screen.getByRole('button', { name: /4K HDR10 from Comet, Change source/ })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: /start|stopped/ })).toBeNull()
  await act(async () => second.resolve())
  await screen.findByRole('button', { name: 'Pause' })
  // Whatever the failed source left behind must not cover the new video.
  expect(mocks.draw).toHaveBeenCalled()
  expect(frozen()).not.toBeVisible()
  view.close()
})

it('clears the frozen frame when playback fails for good', async () => {
  const view = await play()
  mocks.start = () => Promise.reject(new Error('Local media service disconnected'))
  fireEvent.keyDown(window, { code: 'ArrowRight' })
  await screen.findByRole('heading', { name: "Wadi's video player stopped" })
  expect(frozen()).not.toBeVisible()
  expect(opening()).toBeNull()
  view.close()
})

it('opens the source picker from Change before the player has loaded a frame', async () => {
  mocks.chunk.resolve(); mocks.preferences.resolve(); mocks.watch.resolve(); holdStarts()
  const view = show()
  await waitFor(() => expect(mocks.starts).toHaveLength(1))
  fireEvent.click(screen.getByRole('button', { name: /Change source/ }))
  expect(await screen.findByRole('dialog')).toBeInTheDocument()
  view.close()
})

it('hands a copied link over without dressing up as the player', async () => {
  mocks.action = 'copy'
  const view = show()
  expect(document.querySelector('.opening-source')).toBeNull()
  await act(async () => mocks.preferences.resolve())
  expect(await screen.findByRole('textbox', { name: 'Link' })).toBeInTheDocument()
  expect(opening()).toBeNull()
  expect(mocks.starts).toHaveLength(0)
  view.close()
})

function watchChannel() {
  mocks.watch.resolve(); mocks.preferences.resolve()
  const onEnded = vi.fn(), client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const card = ({ failed, state }: ChannelPlayer) => failed ? <p>Channel card: {state.error}</p> : null
  const view = render(<QueryClientProvider client={client}><ChannelPlaybackContext value={{ startAt: 60, onEnded, render: card }}>
    <MediaPlayerPage sourcesOpen={false} onSourcesOpenChange={() => {}} onOpeningChange={() => {}} media={{ id: 'show', type: 'series', name: 'The Long Tide', raw: {} }} target={{ ...episode('one', 1), channel: true }} stream={streams[0]} onBack={() => {}} />
  </ChannelPlaybackContext></QueryClientProvider>)
  return { onEnded, close() { view.unmount(); client.clear() } }
}

it('leaves a failed channel to its own card, once every source has had its turn', async () => {
  mocks.start = async () => { throw new Error('The link has expired (HTTP 410).') }
  const view = watchChannel()
  expect(await screen.findByText('Channel card: The link has expired (HTTP 410).')).toBeInTheDocument()
  expect(mocks.starts.map(start => [start.url, start.position])).toEqual([[streams[0].url, 60], [streams[1].url, 60]])
  expect(document.querySelector('.failed-screen')).toBeNull()
  view.close()
})

it('moves a channel on once at the end, however the end is reached', async () => {
  const view = watchChannel()
  await screen.findByRole('button', { name: 'Pause' })
  const video = document.querySelector('video')!
  await act(async () => { video.currentTime = 119.9; video.dispatchEvent(new Event('ended')) })
  expect(view.onEnded).toHaveBeenCalledOnce()
  expect(screen.queryByText(/Channel card/)).toBeNull()
  view.close()
})

it('does not hold a problem on this computer against the source, and says so once', async () => {
  mocks.start = async () => { throw new Error('This computer has run out of disk space for playback.') }
  const record = vi.spyOn(useSourceHistory.getState(), 'record')
  mocks.chunk.resolve(); mocks.preferences.resolve(); mocks.watch.resolve()
  const view = show()
  expect(await screen.findByRole('heading', { name: 'This computer is out of space' })).toBeInTheDocument()
  await settle()
  expect(mocks.starts).toHaveLength(1)
  expect(record).not.toHaveBeenCalled()
  expect(document.body).not.toHaveTextContent('Playback error')
  view.close()
})

it('stays fullscreen from one episode to the next, and leaves it with the player', async () => {
  fakeFullscreen()
  const view = await play()
  fireEvent.click(screen.getByRole('button', { name: 'Fullscreen' })); await settle()
  expect(document.fullscreenElement).not.toBeNull()
  view.goTo(episode('two', 2)); await screen.findByRole('button', { name: 'Pause' })
  expect(document.fullscreenElement).not.toBeNull()
  view.close(); await settle()
  expect(document.fullscreenElement).toBeNull()
})

it('leaves fullscreen even when the player closes while the browser is still on its way in', async () => {
  fakeFullscreen()
  const enter = document.documentElement.requestFullscreen, ready = Promise.withResolvers<void>()
  vi.spyOn(Element.prototype, 'requestFullscreen').mockImplementation(async function(this: Element) { await ready.promise; await enter.call(this) })
  const view = await play()
  fireEvent.click(screen.getByRole('button', { name: 'Fullscreen' })); view.close()
  ready.resolve(); await settle()
  expect(document.fullscreenElement).toBeNull()
})
