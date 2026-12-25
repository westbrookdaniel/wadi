import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { DesktopBridge } from '@/lib/desktop'
import { useDeviceStore } from '@/store/device-store'
import { useDesktopPlayer } from './use-desktop-player'

// jsdom has no MediaSource or decoder. Only those browser/Electron boundaries are replaced.
const hls = vi.hoisted(() => ({ instances: [] as Array<{ config: { startPosition: number }; emit: (event: string, data?: unknown) => void }> }))
vi.mock('hls.js', () => ({ default: class {
  static Events = { MANIFEST_PARSED: 'ready', ERROR: 'error' }
  listeners = new Map<string, (event: string, data?: unknown) => void>()
  config: { startPosition: number }
  constructor(config: { startPosition: number }) { this.config = config; hls.instances.push(this) }
  emit(event: string, data?: unknown) { this.listeners.get(event)?.(event, data) }
  on(event: string, callback: () => void) { this.listeners.set(event, callback) }
  loadSource() {}
  attachMedia(video: HTMLVideoElement) { video.currentTime = 0; queueMicrotask(() => this.emit('ready')) }
  destroy() {}
} }))
afterEach(() => { hls.instances = []; delete window.wadiDesktop; useDeviceStore.setState({ conversionEnabled: true }); vi.restoreAllMocks() })

type Start = { id: string; position: number; audio: string | null; audioLanguage: string | null; forceVideo: boolean }
function play({ session = {}, report = () => ({ error: null }), ...props }: { session?: object | ((input: Start) => object); report?: () => object } & Partial<Parameters<typeof useDesktopPlayer>[0]> = {}) {
  const video = document.createElement('video'), starts: Start[] = []
  let paused = true
  Object.defineProperty(video, 'paused', { get: () => paused })
  vi.spyOn(video, 'play').mockImplementation(async () => { paused = false; video.dispatchEvent(new Event('play')) })
  vi.spyOn(video, 'pause').mockImplementation(() => { paused = true; video.dispatchEvent(new Event('pause')) })
  vi.spyOn(video, 'load').mockImplementation(() => {})
  window.wadiDesktop = { media: async (action, payload) => {
    if (action !== 'start') return action === 'stop' ? undefined : report()
    const input = payload as Start
    starts.push(input)
    return { id: input.id, url: 'http://127.0.0.1/session/index.m3u8', offset: input.position, duration: 3600, mode: 'remux', hasVideo: true, hasAudio: true, audioTracks: [], selectedAudioTrackId: null, ...(typeof session === 'function' ? session(input) : session) }
  } } as DesktopBridge
  const videoRef = { current: video }
  const hook = renderHook(next => useDesktopPlayer({ videoRef, source: 'https://example.test/film', hints: {}, savedPosition: 0, watched: false, onProgressCommit: () => {}, ...props, ...next }), { initialProps: {} as Partial<Parameters<typeof useDesktopPlayer>[0]> })
  const at = (seconds: number) => act(async () => { video.currentTime = seconds; video.dispatchEvent(new Event('timeupdate')) })
  return { ...hook, video, starts, at, ready: () => waitFor(() => expect(hook.result.current.state.status).toBe('ready')) }
}

it('starts at the saved position when the session begins at an earlier keyframe', async () => {
  const { result, at, ready } = play({ savedPosition: 127, session: { offset: 120 } })
  await ready()
  expect(hls.instances[0].config.startPosition).toBe(7)
  await at(0)
  expect(result.current.state.currentTime).toBe(127)
  await at(8)
  expect(result.current.state.currentTime).toBe(128)
})

it('picks a lost session up where it was, and stops trying when that keeps failing', async () => {
  let losses = 0
  const { result, starts, at, ready } = play({ report: () => ({ error: losses-- > 0 ? 'Playback session ended' : null }) })
  await ready()
  await at(40)
  // A playing video reports its position at most once a second.
  await act(() => new Promise(done => setTimeout(done, 1100)))
  losses = 1
  await at(42)
  await waitFor(() => expect(starts).toHaveLength(2))
  expect(starts[1].position).toBe(42)
  await ready()
  expect(result.current.state).toMatchObject({ error: null, playing: true })
  losses = Infinity
  act(() => result.current.setAudioTrack('2'))
  await waitFor(() => expect(result.current.state.error).toBe('Playback session ended'))
  // The change of audio, then one more recovery: two in a minute is the limit.
  expect(starts).toHaveLength(4)
})

it('leaves a paused video alone when its session ends, until it is played again', async () => {
  let report: object = { error: null }
  const { result, starts, at, ready } = play({ report: () => report })
  await ready()
  await at(40)
  report = { error: 'Playback session ended', retry: true }
  await act(async () => { result.current.pause(); await new Promise(done => setTimeout(done, 1100)) })
  await at(40)
  expect(result.current.state).toMatchObject({ status: 'ready', error: null, playing: false })
  expect(starts).toHaveLength(1)
  report = { error: null }
  await act(async () => { await result.current.play() })
  await waitFor(() => expect(starts).toHaveLength(2))
  expect(starts[1].position).toBe(40)
})

it('converts quietly once when the player cannot decode what it was sent', async () => {
  const { result, starts, ready } = play({ session: input => ({ mode: input.forceVideo ? 'video' : 'remux' }) })
  await ready()
  // Both the element and Hls.js report the same problem.
  await act(async () => { hls.instances[0].emit('error', { fatal: true }); result.current.state.error = null; hls.instances[0].emit('error', { fatal: true }) })
  await waitFor(() => expect(starts).toHaveLength(2))
  expect(starts.map(start => start.forceVideo)).toEqual([false, true])
  await ready()
  expect(result.current.state.error).toBeNull()
})

it('converts when a video plays its sound but has no picture', async () => {
  const { result, video, starts, ready } = play({ session: input => ({ mode: input.forceVideo ? 'video' : 'direct' }) })
  let width = 0
  Object.defineProperty(video, 'videoWidth', { get: () => width })
  await waitFor(() => expect(video.onloadedmetadata).toBeTruthy())
  await act(async () => { video.dispatchEvent(new Event('loadedmetadata')); video.dispatchEvent(new Event('loadeddata')) })
  await waitFor(() => expect(starts.map(start => start.forceVideo)).toEqual([false, true]))
  await ready()
  width = 1920
  await act(async () => video.dispatchEvent(new Event('loadeddata')))
  expect(result.current.state).toMatchObject({ error: null, hasFrame: false })
  expect(starts).toHaveLength(2)
})

it('explains a decoding failure when conversion is off', async () => {
  useDeviceStore.setState({ conversionEnabled: false })
  const { result, starts, ready } = play()
  await ready()
  await act(async () => hls.instances[0].emit('error', { fatal: true }))
  await waitFor(() => expect(result.current.state.error).toMatch(/Enable conversion/))
  expect(starts).toHaveLength(1)
})

it('shows waiting and reconnecting without failing', async () => {
  let report: object = { error: null, reconnecting: true }
  const { result, video, at, ready } = play({ report: () => report })
  await ready()
  await act(async () => video.dispatchEvent(new Event('waiting')))
  expect(result.current.state).toMatchObject({ buffering: true, reconnecting: true, status: 'ready' })
  report = { error: null }
  await act(async () => { video.dispatchEvent(new Event('playing')); await new Promise(done => setTimeout(done, 1100)) })
  await at(3)
  expect(result.current.state).toMatchObject({ buffering: false, reconnecting: false })
})

it('tells the end of the film from a video that stopped early', async () => {
  const onEnded = vi.fn()
  const { result, video, at, ready } = play({ onEnded })
  await ready()
  await at(1200)
  await act(async () => video.dispatchEvent(new Event('ended')))
  expect(result.current.state.error).toBe('The video stopped before the end.')
  expect(onEnded).not.toHaveBeenCalled()
  act(() => result.current.retry())
  await ready()
  await at(3560 - 1200)
  await act(async () => video.dispatchEvent(new Event('ended')))
  expect(onEnded).toHaveBeenCalledOnce()
})

it('stays finished after a seek to the very end, until it is played or moved again', async () => {
  const onEnded = vi.fn(), onProgressCommit = vi.fn()
  const { result, video, starts, at, ready } = play({ onEnded, onProgressCommit, session: { mode: 'direct' } })
  await act(async () => { await Promise.resolve() })
  act(() => video.onloadedmetadata?.(new Event('loadedmetadata')))
  await ready()
  await at(1200)
  await act(() => result.current.seek(3600))
  await at(1200)
  expect(onEnded).toHaveBeenCalledOnce()
  expect(onProgressCommit).toHaveBeenLastCalledWith(3600, 3600)
  expect(result.current.state).toMatchObject({ currentTime: 3600, playing: false })
  await act(() => result.current.seek(1300))
  await at(1300)
  expect(result.current.state.currentTime).toBe(1300)
  await act(() => result.current.seek(3600))
  await act(() => result.current.play())
  await waitFor(() => expect(starts).toHaveLength(2))
  expect(starts[1].position).toBe(0)
})

it('switches to the saved audio language when that arrives after the video', async () => {
  const audioTracks = [{ id: '1', label: 'Commentary', language: 'eng' }, { id: '2', label: '', language: 'jpn' }]
  const { starts, rerender, ready } = play({ session: { audioTracks, selectedAudioTrackId: '2' } })
  await ready()
  rerender({ audioLanguage: 'en' })
  await waitFor(() => expect(starts).toHaveLength(2))
  // The desktop service chooses, because it knows which track is commentary.
  expect(starts[1]).toMatchObject({ audio: null, audioLanguage: 'en' })
})

it("removes Electron's words from a failure and names a lost connection", async () => {
  const { result, unmount } = play({ session: () => { throw new Error("Error invoking remote method 'media': Error: The link has expired (HTTP 410).") } })
  await waitFor(() => expect(result.current.state.error).toBe('The link has expired (HTTP 410).'))
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  act(() => result.current.retry())
  await waitFor(() => expect(result.current.state.error).toBe('This computer is offline.'))
  unmount()
})
