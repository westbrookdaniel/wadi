import { useAppStore } from '@/store/app-store'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MediaPlayerPage } from './media-player-page'
import { ChannelPlaybackContext, type ChannelPlayer } from './channel-playback'
import { initialLocalPlaybackState, initialPlayerState } from './state'
import { defaultAutoPlayback } from '@/store/auto-playback'
import { noteInput, shouldAsk } from './still-watching'
import { readPlaybackPosition, savePlaybackPosition } from '../playback-session'

const mocks = vi.hoisted(() => ({ request: vi.fn(), desktop: vi.fn(), desktopPlayer: vi.fn(), canvases: vi.fn(), url: vi.fn(), update: vi.fn(), reset: vi.fn(), desktopState: {}, audio: [] as unknown[] }))
vi.mock('@/api/client', () => ({ apiRequest: mocks.request, ApiError: Error }))
vi.mock('@/lib/desktop', () => ({ desktopBridge: mocks.desktop }))
vi.mock('./use-player-preferences', () => ({ usePlayerPreferences: () => ({ playbackState: initialLocalPlaybackState, updatePlaybackState: mocks.update, resetToDefaults: mocks.reset }) }))
vi.mock('./use-desktop-player', () => ({ useDesktopPlayer: (options: unknown) => { mocks.desktopPlayer(options); return { state: { ...initialPlayerState, ...mocks.desktopState }, play: mocks.update, pause: mocks.update, seek: mocks.update, setVolume: mocks.update, setAudioTrack: mocks.update, setPlaybackSpeed: mocks.update, toggleMute: mocks.update, retry: mocks.update } } }))
vi.mock('../chromecast', () => ({ getChromecastTransport: () => transport }))
const tv = { state: 'NOT_CONNECTED', listeners: new Map<string, (value?: unknown) => void>(), sent: vi.fn() }
const transport = { setOptions: async () => {}, getCastState: () => tv.state, on: (event: string, listener: () => void) => tv.listeners.set(event, listener), off: () => {}, sendMessage: async (message: unknown) => { await tv.sent(message) }, requestSession: async () => {}, endCurrentSession: () => {} }
vi.mock('mediabunny', () => ({
  ALL_FORMATS: [],
  UrlSource: class { constructor(url: string) { mocks.url(url) } },
  Input: class { computeDuration = async () => 1000; getAudioTracks = async () => mocks.audio; getPrimaryVideoTrack = async () => ({ codec: 'h264', displayWidth: 1280, displayHeight: 720, canDecode: async () => true, canBeTransparent: async () => false }); dispose() {} },
  CanvasSink: class { canvases(position: number) { mocks.canvases(position); return { next: async () => ({ done: true }), return: async () => ({ done: true }) } } },
  AudioBufferSink: class {},
}))
const streams = [{ url: 'https://example.com/film-1080p.mp4', name: 'Example 1080p' }, { url: 'https://example.com/smaller-720p.mp4', name: 'Example 720p' }]
const target = { mediaType: 'movie', mediaId: 'film', videoId: null }
beforeEach(() => {
  mocks.desktop.mockReturnValue(undefined)
  vi.stubGlobal('AudioContext', class { state = 'suspended'; currentTime = 0; destination = {}; resume = async () => {}; createGain() { return { gain: { value: 0 }, connect() {} } }; close = async () => {} })
})
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); mocks.audio = []; tv.state = 'NOT_CONNECTED'; useAppStore.setState({ activeProfileId: null }); localStorage.clear() })

function play({ startAt = 640, sourcesOpen = false } = {}) {
  savePlaybackPosition(target, 300)
  mocks.request.mockImplementation(async (url: string) => {
    if (url.includes('introdb')) return { enabled: false }
    if (url.includes('subtitles')) return { responses: [] }
    if (url === '/api/addons') return { items: [{ id: 'provider', manifest: { name: 'Provider', resources: ['stream'], types: ['movie'] } }] }
    if (url.includes('/streams/')) return { responses: [{ addon_id: 'provider', response: { streams } }] }
    if (url.includes('playback')) return { stream_action: 'internal', external_player_template: 'vlc://{url}' }
    return { items: [] }
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }), draw = vi.fn<(player: ChannelPlayer) => React.ReactNode>(() => <p>Over the video</p>), close = vi.fn()
  const view = render(<QueryClientProvider client={client}><ChannelPlaybackContext value={{ startAt, onEnded: () => {}, render: draw }}><MediaPlayerPage sourcesOpen={sourcesOpen} onSourcesOpenChange={close} onOpeningChange={() => {}} media={{ id: 'film', type: 'movie', name: 'Film', raw: {} }} stream={streams[0]} target={{ ...target, channel: true }} onBack={() => {}} /></ChannelPlaybackContext></QueryClientProvider>)
  return { ...view, client, draw, close }
}
function expectNothingKept() {
  expect(mocks.request.mock.calls.filter(([url]) => /watch-(data|progress|state)/.test(url))).toEqual([])
  expect(readPlaybackPosition(target)).toBe(300)
}

it('begins a channel where it says and leaves the saved position and history alone', async () => {
  const view = play()
  await waitFor(() => expect(mocks.canvases).toHaveBeenCalledWith(640))
  expect(screen.getByText('Over the video')).toBeInTheDocument()
  fireEvent.keyDown(screen.getByRole('slider', { name: 'Seek Film' }), { key: 'ArrowLeft' })
  await waitFor(() => expect(mocks.canvases).toHaveBeenCalledWith(635))
  fireEvent.click(screen.getByRole('button', { name: 'Back' })); view.unmount()
  expectNothingKept()
  view.client.clear()
})

it('changes source partway through a channel at the same place, and still keeps no history', async () => {
  const view = play({ sourcesOpen: true })
  await waitFor(() => expect(mocks.canvases).toHaveBeenCalledWith(640))
  mocks.canvases.mockClear()
  const quality = await screen.findByRole('combobox', { name: 'Playback quality' })
  await waitFor(() => expect(quality).toBeEnabled())
  fireEvent.change(quality, { target: { value: '720' } })
  await waitFor(() => expect(mocks.url).toHaveBeenLastCalledWith(expect.stringContaining('smaller')))
  await waitFor(() => expect(mocks.canvases).toHaveBeenCalledWith(640))
  expect(view.close).toHaveBeenCalledWith(false)
  view.unmount()
  expectNothingKept()
  view.client.clear()
})

it('sends a channel to a TV from where it is, follows it, and keeps no history', async () => {
  vi.stubGlobal('cast', { framework: { CastState: { CONNECTED: 'CONNECTED' } } })
  const view = play()
  await waitFor(() => expect(mocks.canvases).toHaveBeenCalledWith(640))
  act(() => { tv.state = 'CONNECTED'; tv.listeners.get('cast_state_changed')?.() })
  await waitFor(() => expect(tv.sent).toHaveBeenCalledWith(expect.objectContaining({ commandName: 'load', commandArgs: expect.objectContaining({ time: 640, stream: expect.objectContaining({ url: streams[0].url }) }) })))
  act(() => { for (const args of [['duration', 1000], ['currentTime', 700]]) tv.listeners.get('message')?.({ event: 'propChanged', args }) })
  expect(view.draw).toHaveBeenLastCalledWith(expect.objectContaining({ casting: true, state: expect.objectContaining({ currentTime: 700, duration: 1000 }) }))
  view.draw.mock.lastCall![0].seek(20)
  expect(tv.sent).toHaveBeenCalledWith({ type: 'setProp', propName: 'time', propValue: 20 })
  view.unmount()
  expectNothingKept()
  view.client.clear()
  // The next channel opens with the TV still connected, and is sent there from its own place.
  tv.sent.mockClear()
  const next = play({ startAt: 90 })
  await waitFor(() => expect(tv.sent).toHaveBeenCalledWith(expect.objectContaining({ commandName: 'load', commandArgs: expect.objectContaining({ time: 90 }) })))
  await waitFor(() => expect(next.client.isFetching()).toBe(0))
  expect(tv.sent.mock.calls.filter(([message]) => message.commandName === 'load')).toHaveLength(1)
  next.unmount(); next.client.clear(); tv.state = 'NOT_CONNECTED'
})

it('says that the sound can’t play here, but not while the TV plays it', async () => {
  mocks.audio = [{ id: 2, codec: 'ac3', languageCode: 'eng', name: null, canDecode: async () => false }]
  const here = play()
  expect(await screen.findByText('This source has sound this device can’t play.')).toBeInTheDocument(); here.unmount(); here.client.clear()
  vi.stubGlobal('cast', { framework: { CastState: { CONNECTED: 'CONNECTED' } } }); tv.state = 'CONNECTED'
  const there = play()
  await waitFor(() => expect(there.draw).toHaveBeenLastCalledWith(expect.objectContaining({ casting: true, state: expect.objectContaining({ status: 'ready' }) })))
  expect(screen.queryByText(/This source has sound/)).toBeNull(); there.unmount(); there.client.clear()
})

it('hears nothing from the TV about a programme until the TV has loaded it', async () => {
  vi.stubGlobal('cast', { framework: { CastState: { CONNECTED: 'CONNECTED' } } })
  tv.state = 'CONNECTED'
  let loaded = () => {}
  tv.sent.mockImplementation((message: { commandName?: string }) => message.commandName === 'load' ? new Promise<void>(resolve => { loaded = resolve }) : undefined)
  const says = (duration: number, currentTime: number) => act(async () => { for (const args of [['duration', duration], ['currentTime', currentTime]]) tv.listeners.get('message')?.({ event: 'propChanged', args }) })
  const view = play({ startAt: 0 })
  await waitFor(() => expect(tv.sent).toHaveBeenCalledWith(expect.objectContaining({ commandName: 'load' })))
  // It is still at the end of the programme before.
  await says(1500, 1499)
  await waitFor(() => expect(view.draw).toHaveBeenLastCalledWith(expect.objectContaining({ casting: true, state: expect.objectContaining({ status: 'ready' }) })))
  expect(view.draw.mock.calls.some(([{ state }]) => state.duration === 1500)).toBe(false)
  await act(async () => loaded())
  expect(view.draw.mock.lastCall![0].state).toMatchObject({ currentTime: 0, duration: 1000 })
  await says(1010, 3)
  expect(view.draw.mock.lastCall![0].state).toMatchObject({ currentTime: 3, duration: 1010 })
  view.unmount(); view.client.clear(); tv.state = 'NOT_CONNECTED'; tv.sent.mockReset()
})

it('counts a pause on the TV as someone watching, but not the end of the programme', async () => {
  vi.stubGlobal('cast', { framework: { CastState: { CONNECTED: 'CONNECTED' } } })
  tv.state = 'CONNECTED'
  const says = (state: Record<string, unknown>) => act(async () => { for (const args of Object.entries(state)) tv.listeners.get('message')?.({ event: 'propChanged', args }) })
  const idle = () => { vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 4 * 3_600_000 }); noteInput(); vi.useRealTimers() }
  const view = play()
  await waitFor(() => expect(tv.sent).toHaveBeenCalledWith(expect.objectContaining({ commandName: 'load' })))
  idle(); await says({ paused: false, duration: 1000, currentTime: 400 }); expect(shouldAsk(defaultAutoPlayback)).toBe(true)
  await says({ paused: true }); expect(shouldAsk(defaultAutoPlayback)).toBe(false)
  idle(); await says({ paused: false }); expect(shouldAsk(defaultAutoPlayback)).toBe(false)
  idle(); await says({ currentTime: 999 }); await says({ paused: true }); expect(shouldAsk(defaultAutoPlayback)).toBe(true)
  view.unmount(); view.client.clear(); tv.state = 'NOT_CONNECTED'
})

it('counts a media key in the desktop app as someone watching, but not the end of the programme', async () => {
  mocks.desktop.mockReturnValue({})
  const idle = () => { vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 4 * 3_600_000 }); noteInput(); vi.useRealTimers() }
  /** What the player reports; the key itself never reaches the page. */
  const reach = (state: object) => { mocks.desktopState = { status: 'ready', sourceUrl: streams[0].url, duration: 1000, hasFrame: true, ...state }; return play() }
  const playing = reach({ currentTime: 400, playing: true }); idle(); await waitFor(() => expect(playing.draw).toHaveBeenCalled())
  expect(shouldAsk(defaultAutoPlayback)).toBe(true); playing.unmount(); playing.client.clear()
  idle(); const ended = reach({ currentTime: 1000, playing: false }); await waitFor(() => expect(ended.draw).toHaveBeenCalled())
  expect(shouldAsk(defaultAutoPlayback)).toBe(true); ended.unmount(); ended.client.clear()
  idle(); const paused = reach({ currentTime: 400, playing: false }); await waitFor(() => expect(shouldAsk(defaultAutoPlayback)).toBe(false))
  paused.unmount(); paused.client.clear(); mocks.desktopState = {}
})
