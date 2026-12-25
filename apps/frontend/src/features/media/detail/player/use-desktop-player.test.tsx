import { useDeviceStore } from '@/store/device-store'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { DesktopBridge } from '@/lib/desktop'
import { useDesktopPlayer } from './use-desktop-player'

// jsdom has no MediaSource or decoder. Only those browser/Electron boundaries are replaced.
vi.mock('hls.js', () => ({ default: class {
  static Events = { MANIFEST_PARSED: 'ready', ERROR: 'error' }
  listeners = new Map<string, () => void>()
  on(event: string, callback: () => void) { this.listeners.set(event, callback) }
  loadSource() {}
  attachMedia(video: HTMLVideoElement) { video.currentTime = 0; video.playbackRate = video.defaultPlaybackRate; queueMicrotask(() => this.listeners.get('ready')?.()) }
  destroy() {}
} }))

afterEach(() => { useDeviceStore.setState({ detectPlaceholderClips: true }); delete window.wadiDesktop; vi.restoreAllMocks() })

it('applies a restored audio preference before the initial source is ready and resets it for a different source', async () => {
  const video = document.createElement('video')
  vi.spyOn(video, 'play').mockResolvedValue()
  vi.spyOn(video, 'pause').mockImplementation(() => {})
  vi.spyOn(video, 'load').mockImplementation(() => {})
  const media = vi.fn<DesktopBridge['media']>(async (action, payload) => {
    if (action !== 'start') return { error: null }
    const input = z.object({ id: z.string(), audio: z.string().nullable() }).parse(payload)
    return { id: input.id, url: 'http://127.0.0.1/session/index.m3u8', offset: 60, duration: 180, mode: 'audio', hasVideo: true, hasAudio: true, audioTracks: [], selectedAudioTrackId: input.audio }
  })
  window.wadiDesktop = {
    getStartFullscreen: async () => false, setStartFullscreen: async value => value, onStartFullscreenChanged: () => () => {}, appVersion: async () => '0.1.0', updateState: async () => ({ kind: 'idle' }), checkUpdates: async () => ({ kind: 'idle' }), downloadUpdate: async () => {}, restartToUpdate: async () => {}, onUpdate: () => () => {},
    media, onOpenSettings: () => () => {}, openPage: async () => {}, session: async () => true,
    signIn: async () => true, request: async () => ({ status: 200, body: null }), openExternal: async () => {},
  }
  const videoRef = { current: video }
  const { result, rerender, unmount } = renderHook(({ source }: { source?: string }) => useDesktopPlayer({ videoRef, source, hints: {}, savedPosition: 60, watched: false, onProgressCommit: () => {} }), { initialProps: {} })
  act(() => result.current.setAudioTrack('2'))
  expect(media).not.toHaveBeenCalled()
  rerender({ source: 'https://example.com/movie.mkv' })
  await waitFor(() => expect(result.current.state.status).toBe('ready'))
  expect(media.mock.calls.filter(([action]) => action === 'start').at(-1)?.[1]).toMatchObject({ audio: '2' })
  expect(result.current.state.selectedAudioTrackId).toBe('2')
  rerender({ source: 'https://example.com/other-movie.mkv' })
  await waitFor(() => expect(result.current.state.status).toBe('ready'))
  expect(media.mock.calls.filter(([action]) => action === 'start').at(-1)?.[1]).toMatchObject({ audio: null })
  unmount()
})

it('keeps the conversion session on pause, resume, buffered seek and speed changes', async () => {
  const ended = vi.fn()
  const video = document.createElement('video')
  let paused = true
  Object.defineProperty(video, 'paused', { get: () => paused })
  Object.defineProperty(video, 'buffered', { value: { length: 1, start: () => 0, end: () => 30 } })
  vi.spyOn(video, 'play').mockImplementation(async () => { paused = false; video.dispatchEvent(new Event('play')) })
  vi.spyOn(video, 'pause').mockImplementation(() => { paused = true; video.dispatchEvent(new Event('pause')) })
  const load = vi.spyOn(video, 'load').mockImplementation(() => {})
  const media = vi.fn<DesktopBridge['media']>(async (action, payload) => {
    if (action !== 'start') return { error: null }
    const input = z.object({ id: z.string(), position: z.number(), audio: z.string().nullable() }).parse(payload)
    return { id: input.id, url: 'http://127.0.0.1/session/index.m3u8', offset: input.position, duration: 180, mode: 'audio', hasVideo: true, hasAudio: true, audioTracks: [], selectedAudioTrackId: input.audio }
  })
  window.wadiDesktop = {
    getStartFullscreen: async () => false, setStartFullscreen: async value => value, onStartFullscreenChanged: () => () => {}, appVersion: async () => '0.1.0', updateState: async () => ({ kind: 'idle' }), checkUpdates: async () => ({ kind: 'idle' }), downloadUpdate: async () => {}, restartToUpdate: async () => {}, onUpdate: () => () => {},
    media, onOpenSettings: () => () => {}, openPage: async () => {}, session: async () => true,
    signIn: async () => true, request: async () => ({ status: 200, body: null }), openExternal: async () => {},
  }
  const videoRef = { current: video }
  const { result, unmount } = renderHook(() => useDesktopPlayer({ videoRef, source: 'https://example.com/movie.mkv', hints: {}, savedPosition: 0, watched: false, onProgressCommit: () => {}, onEnded: ended }))
  await waitFor(() => expect(result.current.state.playing).toBe(true))
  act(() => { video.currentTime = 12; video.dispatchEvent(new Event('timeupdate')); result.current.pause() })
  expect(result.current.state.currentTime).toBe(12)
  expect(result.current.state.status).toBe('ready')
  expect(result.current.state.playing).toBe(false)
  expect(load).not.toHaveBeenCalled()
  await act(() => result.current.play())
  expect(result.current.state.playing).toBe(true)
  await act(() => result.current.seek(20))
  act(() => result.current.setPlaybackSpeed(2))
  expect(video.currentTime).toBe(20)
  expect(video.playbackRate).toBe(2)
  expect(media.mock.calls.filter(([action]) => action === 'start')).toHaveLength(1)
  expect(media.mock.calls.filter(([action]) => action === 'stop')).toHaveLength(0)
  act(() => result.current.setAudioTrack('2'))
  await waitFor(() => expect(result.current.state.status).toBe('ready'))
  expect(media.mock.calls.filter(([action]) => action === 'start').at(-1)?.[1]).toMatchObject({ audio: '2', position: 20 })
  expect(video.playbackRate).toBe(2)
  act(() => result.current.setAudioTrack(null))
  await waitFor(() => expect(result.current.state.status).toBe('ready'))
  expect(media.mock.calls.filter(([action]) => action === 'start').at(-1)?.[1]).toMatchObject({ audio: null, position: 20 })
  expect(video.playbackRate).toBe(2)

  act(() => result.current.pause())
  await act(() => result.current.seek(100))
  await waitFor(() => expect(result.current.state.status).toBe('ready'))
  expect(result.current.state.playing).toBe(false)
  expect(media.mock.calls.filter(([action]) => action === 'start')).toHaveLength(4)
  await act(() => result.current.seek(180))
  expect(result.current.state).toMatchObject({ currentTime: 180, playing: false, status: 'ready' })
  expect(media.mock.calls.filter(([action]) => action === 'start')).toHaveLength(4)
  expect(ended).toHaveBeenCalledOnce()
  ended.mockClear()
  await act(() => result.current.seek(110))
  act(() => { video.currentTime = 5; video.dispatchEvent(new Event('ended')) })
  expect(ended).not.toHaveBeenCalled()
  act(() => { video.currentTime = 80; video.dispatchEvent(new Event('ended')) })
  expect(ended).toHaveBeenCalledOnce()
  unmount()
  expect(media.mock.calls.filter(([action]) => action === 'stop')).toHaveLength(4)
})

it('honors pause, resume and a newer seek while an earlier conversion is still loading', async () => {
  const video = document.createElement('video')
  let paused = true
  Object.defineProperty(video, 'paused', { get: () => paused })
  vi.spyOn(video, 'play').mockImplementation(async () => { paused = false; video.dispatchEvent(new Event('play')) })
  vi.spyOn(video, 'pause').mockImplementation(() => { paused = true; video.dispatchEvent(new Event('pause')) })
  vi.spyOn(video, 'load').mockImplementation(() => {})
  const pending: Array<{ id: string; position: number; resolve: (value: unknown) => void; reject: (reason: Error) => void }> = []
  const media = vi.fn<DesktopBridge['media']>(async (action, payload) => {
    if (action !== 'start') return { error: null }
    const input = z.object({ id: z.string(), position: z.number() }).parse(payload)
    return new Promise((resolve, reject) => pending.push({ ...input, resolve, reject }))
  })
  const finish = (index: number) => {
    const request = pending[index]
    request.resolve({ id: request.id, url: 'http://127.0.0.1/session/index.m3u8', offset: request.position, duration: 180, mode: 'audio', hasVideo: true, hasAudio: true, audioTracks: [], selectedAudioTrackId: null })
  }
  window.wadiDesktop = {
    getStartFullscreen: async () => false, setStartFullscreen: async value => value, onStartFullscreenChanged: () => () => {}, appVersion: async () => '0.1.0', updateState: async () => ({ kind: 'idle' }), checkUpdates: async () => ({ kind: 'idle' }), downloadUpdate: async () => {}, restartToUpdate: async () => {}, onUpdate: () => () => {},
    media, onOpenSettings: () => () => {}, openPage: async () => {}, session: async () => true,
    signIn: async () => true, request: async () => ({ status: 200, body: null }), openExternal: async () => {},
  }
  const videoRef = { current: video }
  const { result, rerender, unmount } = renderHook(({ source }) => useDesktopPlayer({ videoRef, source, hints: {}, savedPosition: 0, watched: false, onProgressCommit: () => {} }), { initialProps: { source: 'https://example.com/movie.mkv' } })
  await act(async () => finish(0))
  await waitFor(() => expect(result.current.state.playing).toBe(true))
  await act(() => result.current.seek(90))
  expect(result.current.state).toMatchObject({ status: 'loading', currentTime: 90, duration: 180, playing: true })
  act(() => result.current.toggle())
  expect(result.current.state.playing).toBe(false)
  act(() => result.current.toggle())
  expect(result.current.state.playing).toBe(true)
  expect(pending).toHaveLength(2)
  act(() => result.current.toggle())
  await act(() => result.current.seek(120))
  expect(pending).toHaveLength(3)
  expect(result.current.state).toMatchObject({ status: 'loading', currentTime: 120, playing: false })
  await act(async () => finish(1))
  expect(result.current.state).toMatchObject({ status: 'loading', currentTime: 120, playing: false })
  expect(media).toHaveBeenCalledWith('stop', pending[1].id)
  await act(async () => finish(2))
  await waitFor(() => expect(result.current.state.status).toBe('ready'))
  expect(result.current.state.currentTime).toBe(120)
  expect(result.current.state.playing).toBe(false)
  expect(video.paused).toBe(true)
  await act(() => result.current.play())
  expect(result.current.state.playing).toBe(true)
  await act(() => result.current.seek(150))
  await act(async () => pending[3].reject(new Error('Provider unavailable')))
  expect(result.current.state).toMatchObject({ status: 'error', playing: false, error: 'Provider unavailable' })
  rerender({ source: 'https://example.com/other-movie.mkv' })
  expect(result.current.state).toMatchObject({ status: 'loading', duration: 0, hasAudio: false, audioTracks: [] })
  unmount()
})

it.each([true, false])('desktop placeholder detection enabled=%s', async enabled => {
  useDeviceStore.setState({ detectPlaceholderClips: enabled })
  const video = document.createElement('video')
  vi.spyOn(video, 'play').mockResolvedValue()
  vi.spyOn(video, 'pause').mockImplementation(() => {})
  vi.spyOn(video, 'load').mockImplementation(() => {})
  const media = vi.fn<DesktopBridge['media']>(async (action, payload) => {
    if (action !== 'start') return { error: null }
    const input = z.object({ id: z.string(), audio: z.string().nullable() }).parse(payload)
    return { id: input.id, url: 'http://127.0.0.1/session/index.m3u8', offset: 60, duration: 8, mode: 'audio', hasVideo: true, hasAudio: true, audioTracks: [], selectedAudioTrackId: input.audio }
  })
  window.wadiDesktop = {
    getStartFullscreen: async () => false, setStartFullscreen: async value => value, onStartFullscreenChanged: () => () => {}, appVersion: async () => '0.1.0', updateState: async () => ({ kind: 'idle' }), checkUpdates: async () => ({ kind: 'idle' }), downloadUpdate: async () => {}, restartToUpdate: async () => {}, onUpdate: () => () => {},
    media, onOpenSettings: () => () => {}, openPage: async () => {}, session: async () => true,
    signIn: async () => true, request: async () => ({ status: 200, body: null }), openExternal: async () => {},
  }
  const videoRef = { current: video }
  const commit = vi.fn(), ended = vi.fn()
  const providerStream = { name: 'Comet [TB⬇️]', description: '1 GB' }
  const { result, unmount } = renderHook(() => useDesktopPlayer({ videoRef, source: 'https://example.test/movie', providerStream, hints: {}, savedPosition: 0, watched: false, onProgressCommit: commit, onEnded: ended }))
  if (!enabled) {
    await waitFor(() => expect(result.current.state.status).toBe('ready'))
    expect(result.current.state.error).toBeNull()
    expect(video.play).toHaveBeenCalled()
    unmount()
    return
  }
  await waitFor(() => expect(result.current.state.status).toBe('error'))
  expect(result.current.state.error).toContain('not cached yet')
  expect(video.play).not.toHaveBeenCalled()
  expect(media).toHaveBeenCalledWith('stop', expect.any(String))
  expect(ended).not.toHaveBeenCalled()
  unmount()
  expect(commit).not.toHaveBeenCalled()
})

it('keeps playing when a restart interrupts a play request that had not settled', async () => {
  const video = document.createElement('video')
  let interrupted: ((reason: Error) => void) | undefined
  vi.spyOn(video, 'play').mockImplementation(() => new Promise<void>((_, reject) => { interrupted = reject }))
  // Browsers reject a waiting play() when the source under it is removed.
  vi.spyOn(video, 'pause').mockImplementation(() => interrupted?.(new Error('interrupted')))
  vi.spyOn(video, 'load').mockImplementation(() => {})
  window.wadiDesktop = { media: async (action, payload) => action === 'start'
    ? { id: (payload as { id: string }).id, url: 'http://127.0.0.1/session/index.m3u8', offset: 0, duration: 180, mode: 'audio', hasVideo: true, hasAudio: true, audioTracks: [], selectedAudioTrackId: null }
    : { error: null } } as DesktopBridge
  const videoRef = { current: video }
  const { result, unmount } = renderHook(() => useDesktopPlayer({ videoRef, source: 'https://example.test/movie', hints: {}, savedPosition: 0, watched: false, onProgressCommit: () => {} }))
  await waitFor(() => expect(video.play).toHaveBeenCalledTimes(1))
  act(() => result.current.setAudioTrack('2'))
  await waitFor(() => expect(video.play).toHaveBeenCalledTimes(2))
  expect(result.current.state.playing).toBe(true)
  // The same holds for a play the viewer asked for.
  await act(async () => result.current.pause())
  act(() => { void result.current.play() })
  expect(video.play).toHaveBeenCalledTimes(3)
  act(() => result.current.setAudioTrack('3'))
  await waitFor(() => expect(video.play).toHaveBeenCalledTimes(4))
  expect(result.current.state.playing).toBe(true)
  unmount()
})
