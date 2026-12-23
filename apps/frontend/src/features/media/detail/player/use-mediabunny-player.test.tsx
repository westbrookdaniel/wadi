import { useDeviceStore } from '@/store/device-store'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useMediabunnyPlayer } from './use-mediabunny-player'
const fixture = vi.hoisted(() => ({ duration: 120, inputs: 0, sinks: [] as string[], tracks: [{ id: 1, languageCode: 'eng', name: '440 Hz', sampleRate: 48000, codec: 'opus', canDecode: async () => true }, { id: 2, languageCode: 'jpn', name: '880 Hz', sampleRate: 48000, codec: 'opus', canDecode: async () => true }] }))
vi.mock('mediabunny', () => ({
  ALL_FORMATS: [], UrlSource: class {}, CanvasSink: class {},
  Input: class { constructor() { fixture.inputs++ } computeDuration = async () => fixture.duration; getPrimaryVideoTrack = async () => null; getAudioTracks = async () => fixture.tracks; dispose() {} },
  AudioBufferSink: class { constructor(track: { id: number }) { fixture.sinks.push(String(track.id)) } async *buffers() {} },
}))
class AudioContextFixture {
  static instances: AudioContextFixture[] = []
  currentTime = 0; state = 'suspended'; destination = {}; resume = vi.fn(async () => { this.state = 'running' }); close = vi.fn(async () => {})
  constructor() { AudioContextFixture.instances.push(this) }
  createGain() { return { connect() {}, gain: { value: 1, setValueAtTime() {} } } }
}
afterEach(() => { useDeviceStore.setState({ detectPlaceholderClips: true }); vi.unstubAllGlobals(); fixture.duration = 120; fixture.inputs = 0; fixture.sinks = []; AudioContextFixture.instances = [] })
function renderPlayer() {
  vi.stubGlobal('AudioContext', AudioContextFixture)
  vi.stubGlobal('requestAnimationFrame', () => 1); vi.stubGlobal('cancelAnimationFrame', () => {})
  const canvasRef = { current: null }
  return renderHook(() => useMediabunnyPlayer({ canvasRef, url: 'https://example.invalid/multitrack.webm', authToken: null, savedPosition: 60, watched: false, preferredAudioLanguage: null, selectedAudioTrackId: null, initialPlaybackSpeed: 1, onProgressCommit: vi.fn() }))
}
it('changes the actual audio sink without reloading source or losing paused position, volume/mute/speed', async () => {
  const view = renderPlayer()
  await waitFor(() => expect(view.result.current.state.status).toBe('ready'))
  await act(async () => { view.result.current.seek(75); view.result.current.setVolume(0.3); view.result.current.toggleMute(); view.result.current.setPlaybackSpeed(1.25) })
  await act(async () => view.result.current.setAudioTrack('2'))
  expect(fixture.sinks).toEqual(['1', '2'])
  expect(fixture.inputs).toBe(1)
  expect(view.result.current.state).toMatchObject({ selectedAudioTrackId: '2', currentTime: 75, playing: false, volume: 0.3, muted: true, playbackSpeed: 1.25 })
  await act(async () => view.result.current.setAudioTrack(null))
  expect(fixture.sinks.at(-1)).toBe('1')
  expect(view.result.current.state.currentTime).toBe(75)
})
it('keeps intended playback through rapid switches while resume is pending', async () => {
  const view = renderPlayer()
  await waitFor(() => expect(view.result.current.state.status).toBe('ready'))
  await act(async () => view.result.current.play())
  const context = AudioContextFixture.instances[0]
  context.state = 'suspended'
  const resumes: Array<() => void> = []
  context.resume.mockImplementation(() => new Promise<void>(resolve => resumes.push(resolve)))
  let first!: Promise<void>, second!: Promise<void>
  await act(async () => { first = view.result.current.setAudioTrack('2') })
  await waitFor(() => expect(resumes.length).toBe(1))
  await act(async () => { second = view.result.current.setAudioTrack('1') })
  await waitFor(() => expect(resumes.length).toBe(2))
  await act(async () => { resumes.forEach(resolve => resolve()); await Promise.all([first, second]) })
  expect(view.result.current.state).toMatchObject({ selectedAudioTrackId: '1', playing: true, currentTime: 60 })
  expect(fixture.inputs).toBe(1)
})

it('changing audio after a seek to the end keeps playback stopped at the end', async () => {
  const view = renderPlayer()
  await waitFor(() => expect(view.result.current.state.status).toBe('ready'))
  await act(async () => view.result.current.play())
  await act(async () => view.result.current.seek(120))
  await act(async () => view.result.current.setAudioTrack('2'))
  expect(view.result.current.state).toMatchObject({ selectedAudioTrackId: '2', playing: false, currentTime: 120 })
})

it('duplicate selection during resume cannot retain stale pause intent after explicit Pause/Play', async () => {
  const view = renderPlayer()
  await waitFor(() => expect(view.result.current.state.status).toBe('ready'))
  await act(async () => view.result.current.play())
  const context = AudioContextFixture.instances[0]
  context.state = 'suspended'
  let resume!: () => void
  context.resume.mockImplementationOnce(() => new Promise<void>(resolve => { resume = resolve }))
  let change!: Promise<void>
  await act(async () => { change = view.result.current.setAudioTrack('2') })
  await waitFor(() => expect(resume).toBeDefined())
  await act(async () => view.result.current.setAudioTrack('2'))
  act(() => view.result.current.pause())
  await act(async () => { resume(); await change })
  expect(view.result.current.state.playing).toBe(false)
  await act(async () => view.result.current.play())
  await act(async () => view.result.current.setAudioTrack('1'))
  expect(view.result.current.state.playing).toBe(true)
  expect(fixture.inputs).toBe(1)
})

it.each([true, false])('web placeholder detection enabled=%s', async enabled => {
  useDeviceStore.setState({ detectPlaceholderClips: enabled })
  vi.stubGlobal('AudioContext', AudioContextFixture)
  fixture.duration = 8
  vi.stubGlobal('requestAnimationFrame', () => 1); vi.stubGlobal('cancelAnimationFrame', () => {})
  const commit = vi.fn(), ended = vi.fn(), canvasRef = { current: null }
  const providerStream = { name: 'Comet [TB⬇️]' }
  const view = renderHook(() => useMediabunnyPlayer({ providerStream, canvasRef, url: 'https://example.test/proxy', sourceIdentity: 'https://provider.test/movie', authToken: null, savedPosition: 0, watched: false, preferredAudioLanguage: null, selectedAudioTrackId: null, initialPlaybackSpeed: 1, onProgressCommit: commit, onEnded: ended }))
  if (!enabled) {
    await waitFor(() => expect(view.result.current.state.status).toBe('ready'))
    expect(view.result.current.state.error).toBeNull()
    expect(fixture.sinks).toEqual(['1'])
    view.unmount()
    return
  }
  await waitFor(() => expect(view.result.current.state.status).toBe('error'))
  expect(view.result.current.state.sourceUrl).toBe('https://provider.test/movie')
  expect(view.result.current.state.error).toContain('not cached yet')
  expect(fixture.sinks).toEqual([])
  view.unmount()
  expect(commit).not.toHaveBeenCalled()
  expect(ended).not.toHaveBeenCalled()
})

it('finishes a seek that Play or an audio change overtakes', async () => {
  const view = renderPlayer()
  await waitFor(() => expect(view.result.current.state.status).toBe('ready'))
  await act(async () => { void view.result.current.seek(75); await view.result.current.play() })
  expect(view.result.current.state).toMatchObject({ hasFrame: true, playing: true, currentTime: 75 })
  await act(async () => { void view.result.current.seek(80); await view.result.current.setAudioTrack('2') })
  expect(view.result.current.state).toMatchObject({ hasFrame: true, currentTime: 80 })
})
