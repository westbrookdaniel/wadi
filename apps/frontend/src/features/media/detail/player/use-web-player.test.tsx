import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeVideo } from '@/test/video'
import { useDeviceStore } from '@/store/device-store'
import { useWebPlayer } from './use-web-player'
import { SourceProblem, type FileAudio, type OpenFile } from './web-source'
import type { FileSubtitles } from './web-subtitles'

// Reading a file and feeding MediaSource belong to a real browser: scripts/player-smoke/web-formats.mjs covers them. This is what is decided around them.
const mocks = vi.hoisted(() => ({ open: vi.fn(), repackage: vi.fn(), plan: vi.fn(), seek: vi.fn(), setAudio: vi.fn(), close: vi.fn(), fail: (() => {}) as (problem: unknown) => void, picture: 'video/mp4' as string | null, stuck: false, ahead: 0 }))
vi.mock('./web-source', async original => ({ ...await original<object>(), openFile: mocks.open }))
vi.mock('./web-remux', () => ({ videoType: async () => mocks.picture, planAudio: mocks.plan, repackage: mocks.repackage }))

const sound = (id: string, language: string, more: Partial<FileAudio> = {}): FileAudio => ({ id, language, label: language, default: false, track: { id, getCodecParameterString: async () => 'ec-3', getCodec: async () => 'eac3' } as unknown as FileAudio['track'], ...more })
const file = (audios: FileAudio[], more: Partial<OpenFile> = {}): OpenFile => ({
  container: 'video/x-matroska', audios, subtitles: null, recall: async () => {}, ranges: true, leave: () => {}, close: mocks.close, measure: async () => ({ duration: 1000, start: 0 }),
  video: { getCodecParameterString: async () => 'avc1.640028', getCodec: async () => 'avc' } as unknown as OpenFile['video'], ...more,
})
let video: ReturnType<typeof fakeVideo>
beforeEach(() => {
  video = fakeVideo()
  mocks.picture = 'video/mp4'; mocks.stuck = false; mocks.ahead = 0; mocks.plan.mockImplementation(async (track: unknown) => ({ track, type: 'audio/mp4' }))
  mocks.repackage.mockImplementation(async (options: { video: HTMLVideoElement; position: number; onFailed: (problem: unknown) => void }) => {
    options.video.src = 'blob:here'; options.video.currentTime = options.position; mocks.fail = options.onFailed
    return { ahead: () => mocks.ahead, resumesAt: () => 0, stuck: () => mocks.stuck, seek: mocks.seek, setAudio: mocks.setAudio, close: () => {} }
  })
})
afterEach(() => { video.restore(); vi.useRealTimers(); vi.clearAllMocks(); useDeviceStore.setState({ detectPlaceholderClips: true }) })

function open(source = 'https://example.test/film.mkv', options: Partial<Parameters<typeof useWebPlayer>[0]> = {}) {
  const element = document.createElement('video'), videoRef = { current: element }, onProgressCommit = vi.fn(), onEnded = vi.fn()
  // A browser that opens MP4 and not Matroska, like Safari.
  vi.mocked(HTMLMediaElement.prototype.canPlayType).mockImplementation(type => /mp4/.test(type) && !/ec-3/.test(type) ? 'probably' : '')
  const hook = renderHook((props: Partial<Parameters<typeof useWebPlayer>[0]>) => useWebPlayer({ videoRef, source, savedPosition: 60, watched: false, onProgressCommit, onEnded, ...options, ...props }), { initialProps: {} })
  return { ...hook, element, onProgressCommit, onEnded, state: () => hook.result.current.state, ready: () => waitFor(() => expect(hook.result.current.state).toMatchObject({ status: 'ready', hasFrame: true })) }
}
const online = (value: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value)

it('hands the link to the browser when it can play what is inside, and closes its own connection first', async () => {
  mocks.open.mockResolvedValue(file([sound('1', 'eng', { track: { getCodecParameterString: async () => 'mp4a.40.2' } as unknown as FileAudio['track'] })], { container: 'video/mp4' }))
  const player = open('https://example.test/film.mp4'); await player.ready()
  expect(video.sources).toHaveBeenCalledExactlyOnceWith('https://example.test/film.mp4')
  expect(mocks.close.mock.invocationCallOrder[0]).toBeLessThan(video.sources.mock.invocationCallOrder[0])
  expect(player.element.currentTime).toBe(60); expect(player.state()).toMatchObject({ duration: 1000, playing: true, selectedAudioTrackId: '1' })
  expect(mocks.repackage).not.toHaveBeenCalled()
  await act(() => player.result.current.seek(700)); expect(player.element.currentTime).toBe(700); expect(video.sources).toHaveBeenCalledOnce()
  player.unmount()
})

const inFile = (...texts: boolean[]) => ({ shift: 0, watched: true, tracks: texts.map((text, index) => ({ id: String(index + 2), label: '', language: 'eng', forced: false, text, url: text ? `in-file:1/${index}` : null })) }) as unknown as FileSubtitles

it('repackages a file the browser could play when it has subtitles to read, but not for pictures, or when that is not possible', async () => {
  const plain = [sound('1', 'jpn', { track: { getCodecParameterString: async () => 'mp4a.40.2' } as unknown as FileAudio['track'] })], container = 'video/mp4'
  mocks.open.mockResolvedValue(file(plain, { container, subtitles: inFile(true, false), measure: async () => ({ duration: 1000, start: 58 }) }))
  const player = open(); await player.ready()
  expect(mocks.repackage).toHaveBeenCalledOnce(); expect(player.state().subtitleTracks).toHaveLength(2)
  // The player counts from zero, whatever the file does.
  expect((await mocks.open.mock.results[0].value as OpenFile).subtitles!.shift).toBe(58); player.unmount()
  mocks.open.mockResolvedValue(file(plain, { container, subtitles: inFile(false) }))
  const pictures = open(); await pictures.ready(); expect(mocks.repackage).toHaveBeenCalledOnce(); expect(pictures.state().subtitleTracks).toMatchObject([{ text: false }]); pictures.unmount()
  mocks.picture = null; mocks.open.mockResolvedValue(file(plain, { container, subtitles: inFile(true) }))
  const native = open(); await native.ready(); expect(mocks.repackage).toHaveBeenCalledOnce(); expect(native.state().subtitleTracks).toEqual([]); native.unmount()
})

it('leaves the file to the browser when repackaging it for its subtitles goes wrong, at once or partway, but not when the connection does', async () => {
  const plain = [sound('1', 'jpn', { track: { getCodecParameterString: async () => 'mp4a.40.2' } as unknown as FileAudio['track'] })], url = 'https://example.test/film.mkv'
  const both = () => file(plain, { container: 'video/mp4', subtitles: inFile(true, false) })
  mocks.open.mockImplementation(async () => both())
  mocks.repackage.mockRejectedValueOnce(new DOMException('', 'NotSupportedError'))
  const first = open(); await waitFor(() => expect(video.sources).toHaveBeenLastCalledWith(url)); await first.ready()
  expect(first.state()).toMatchObject({ error: null, currentTime: 60, subtitleTracks: [{ text: false }] }); expect(mocks.repackage).toHaveBeenCalledOnce(); first.unmount()

  mocks.repackage.mockClear(); video.sources.mockClear()
  const later = open(); await later.ready(); act(() => { later.element.currentTime = 200 })
  // It may have been a moment's trouble, so it gets the same second and third chance as any other.
  for (const tries of [2, 3]) { act(() => mocks.fail(new SourceProblem('This video could not be decoded in this browser.'))); await waitFor(() => expect(mocks.repackage).toHaveBeenCalledTimes(tries)); await later.ready() }
  act(() => mocks.fail(new SourceProblem('This video could not be decoded in this browser.')))
  await waitFor(() => expect(video.sources).toHaveBeenLastCalledWith(url)); await later.ready()
  expect(later.state()).toMatchObject({ error: null, currentTime: 200, playing: true }); expect(mocks.repackage).toHaveBeenCalledTimes(3); later.unmount()

  video.sources.mockClear(); mocks.open.mockImplementation(async () => ({ ...both(), measure: async () => { throw new SourceProblem('The network connection to the provider failed.', true) } }))
  const gone = open(); await waitFor(() => expect(gone.state()).toMatchObject({ status: 'error', error: 'The network connection to the provider failed.' }))
  expect(video.sources).not.toHaveBeenCalled(); gone.unmount()
})

it('looks up what is still on after every jump, once the picture is there, and keeps what it read when the source opens again', async () => {
  const recall = vi.fn(async () => {}), subtitles = inFile(true)
  mocks.open.mockResolvedValue(file([sound('1', 'jpn')], { subtitles, recall }))
  const player = open(); await player.ready(); await act(() => new Promise(resolve => setTimeout(resolve, 600))); expect(recall).not.toHaveBeenCalled()
  mocks.ahead = 5; await waitFor(() => expect(recall).toHaveBeenCalledExactlyOnceWith(60))
  Object.defineProperty(player.element, 'buffered', { value: { length: 0 } }); mocks.seek.mockImplementation((seconds: number) => { player.element.currentTime = seconds })
  await act(() => player.result.current.seek(700)); await waitFor(() => expect(recall).toHaveBeenCalledTimes(2)); expect(recall).toHaveBeenLastCalledWith(700)
  expect(mocks.open.mock.calls[0][1].subtitles).toBeUndefined(); mocks.ahead = 0
  act(() => mocks.fail(new SourceProblem('The network connection to the provider failed.', true)))
  await waitFor(() => expect(mocks.open).toHaveBeenCalledTimes(2)); expect(mocks.open.mock.calls[1][1].subtitles).toBe(subtitles)
  player.unmount()
})

it('gives the link to the browser unread when the provider keeps web pages out', async () => {
  mocks.open.mockResolvedValue('closed')
  const player = open(); await player.ready()
  expect(video.sources).toHaveBeenCalledExactlyOnceWith('https://example.test/film.mkv'); expect(player.element.currentTime).toBe(60)
  player.unmount()
})

it('counts a film as not playing when the browser leaves its sound out, and plays it anyway when asked again', async () => {
  mocks.open.mockResolvedValue('closed')
  const player = open(); await player.ready()
  Object.defineProperty(player.element, 'webkitAudioDecodedByteCount', { value: 0 })
  // Jumping ahead is not listening.
  act(() => { player.element.currentTime = 600 }); expect(player.state().status).toBe('ready')
  video.played(player.element, 3); act(() => { player.element.currentTime = 603 }); expect(player.state().status).toBe('ready')
  video.played(player.element, 5); act(() => { player.element.currentTime = 605 })
  expect(player.state()).toMatchObject({ status: 'error', error: 'This video has no sound this browser can play.', playing: false }); expect(player.element.paused).toBe(true)
  // Nothing holds on to the provider behind the failure.
  await waitFor(() => expect(player.element.src).toBe(''), { timeout: 2000 })
  act(() => player.result.current.retry()); await player.ready()
  video.played(player.element, 5); act(() => { player.element.currentTime = 610 })
  expect(player.state()).toMatchObject({ status: 'ready', playing: true, warning: 'This video has no sound this browser can play.' })
  player.unmount()
})

it('repackages what the browser cannot open, and starts with the viewer’s language rather than commentary', async () => {
  mocks.open.mockResolvedValue(file([sound('1', 'eng', { kind: 'commentary', default: true }), sound('2', 'fre'), sound('3', 'en')]))
  const player = open(undefined, { audioLanguage: 'eng' }); await player.ready()
  expect(mocks.repackage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ position: 60, duration: 1000 }))
  expect(player.state()).toMatchObject({ selectedAudioTrackId: '3', warning: null }); expect(player.state().audioTracks).toHaveLength(3)
  player.unmount(); expect(mocks.close).toHaveBeenCalled()
})

it('changes the sound without opening the source again or losing position, pause, volume and speed', async () => {
  mocks.open.mockResolvedValue(file([sound('1', 'eng'), sound('2', 'fre')]))
  const player = open(); await player.ready()
  act(() => { player.result.current.setVolume(.4); player.result.current.setPlaybackSpeed(1.5); player.result.current.pause() })
  act(() => player.result.current.setAudioTrack('2'))
  await waitFor(() => expect(mocks.setAudio).toHaveBeenCalledOnce())
  expect(player.state()).toMatchObject({ selectedAudioTrackId: '2', playing: false, volume: .4, playbackSpeed: 1.5, currentTime: 60 })
  expect(player.element).toMatchObject({ paused: true, volume: .4, playbackRate: 1.5 }); expect(mocks.open).toHaveBeenCalledOnce()
  mocks.plan.mockResolvedValue(null)
  act(() => player.result.current.setAudioTrack('1'))
  await waitFor(() => expect(player.state().refusedAudioTrackId).toBe('1')); expect(player.state().selectedAudioTrackId).toBe('2')
  // Opening the source again starts with the sound that plays.
  mocks.plan.mockImplementation(async (track: unknown) => ({ track, type: 'audio/mp4' }))
  act(() => mocks.fail(new SourceProblem('The network connection to the provider failed.', true))); await act(() => player.result.current.play())
  await waitFor(() => expect(mocks.repackage).toHaveBeenCalledTimes(2)); await player.ready(); expect(player.state().selectedAudioTrackId).toBe('2')
  player.unmount()
})

it('takes the same language in another format when the best one cannot play, and says which sound it was when none can', async () => {
  mocks.plan.mockImplementation(async (track: { id: string }) => track.id === '2' ? { track, type: 'audio/mp4' } : null)
  mocks.open.mockResolvedValue(file([sound('1', 'eng', { default: true }), sound('2', 'eng')]))
  const player = open(); await player.ready(); expect(player.state().selectedAudioTrackId).toBe('2'); player.unmount()
  mocks.open.mockResolvedValue(file([sound('1', 'eng')]))
  const silent = open(); await waitFor(() => expect(silent.state().status).toBe('error'))
  expect(silent.state().error).toBe("This browser can't decode the sound in this video (Dolby Digital Plus)."); silent.unmount()
  mocks.picture = null
  const blind = open(); await waitFor(() => expect(blind.state().error).toBe("This browser can't decode the picture in this video (AVC).")); blind.unmount()
})

it('fails when only another language would play, so that another source can have the right one, and plays it when asked again', async () => {
  mocks.plan.mockImplementation(async (track: { id: string }) => track.id === '3' ? { track, type: 'audio/mp4' } : null)
  mocks.open.mockResolvedValue(file([sound('1', 'eng', { default: true }), sound('2', 'eng', { kind: 'commentary' }), sound('4', 'fre'), sound('3', 'jpn')]))
  const player = open(undefined, { audioLanguage: 'en' })
  await waitFor(() => expect(player.state()).toMatchObject({ status: 'error', error: "This browser can't decode the sound in this video (Dolby Digital Plus)." }))
  act(() => player.result.current.retry()); await player.ready()
  const note = expect.stringContaining('another language')
  expect(player.state()).toMatchObject({ selectedAudioTrackId: '3', warning: note })
  // Asking for the usual one once more changes nothing, and what plays keeps its note.
  act(() => player.result.current.setAudioTrack('1'))
  await waitFor(() => expect(player.state().refusedAudioTrackId).toBe('1')); expect(player.state()).toMatchObject({ status: 'ready', selectedAudioTrackId: '3', warning: note })
  player.unmount()
})

it('picks up at the same place after losing the connection, and gives up when that keeps happening', async () => {
  mocks.open.mockResolvedValue(file([sound('1', 'eng')]))
  const player = open(); await player.ready()
  act(() => { player.element.currentTime = 200 })
  for (const tries of [2, 3]) {
    act(() => mocks.fail(new SourceProblem('The network connection to the provider failed.', true)))
    await waitFor(() => expect(mocks.repackage).toHaveBeenCalledTimes(tries)); await player.ready()
    expect(mocks.repackage).toHaveBeenLastCalledWith(expect.objectContaining({ position: 200 })); expect(player.state().playing).toBe(true)
  }
  act(() => mocks.fail(new SourceProblem('The network connection to the provider failed.', true)))
  await waitFor(() => expect(player.state()).toMatchObject({ status: 'error', error: 'The network connection to the provider failed.', currentTime: 200 }))
  act(() => player.result.current.retry())
  await waitFor(() => expect(mocks.repackage).toHaveBeenCalledTimes(4)); expect(mocks.repackage).toHaveBeenLastCalledWith(expect.objectContaining({ position: 200 }))
  player.unmount()
})

it('opens the source again when a browser has emptied its buffer', async () => {
  mocks.open.mockResolvedValue(file([sound('1', 'eng')]))
  const player = open(); await player.ready()
  act(() => { player.element.currentTime = 200 }); mocks.stuck = true
  await waitFor(() => expect(mocks.repackage).toHaveBeenCalledTimes(2), { timeout: 4000 }); mocks.stuck = false
  await player.ready(); expect(mocks.repackage).toHaveBeenLastCalledWith(expect.objectContaining({ position: 200 }))
  player.unmount()
})

it('names a missing connection at once, and carries on when it is back', async () => {
  mocks.open.mockResolvedValue(file([sound('1', 'eng')]))
  const player = open(); await player.ready()
  online(false); act(() => mocks.fail(new SourceProblem('The network connection to the provider failed.', true)))
  await waitFor(() => expect(player.state().error).toBe('This computer is offline.')); expect(mocks.repackage).toHaveBeenCalledOnce()
  online(true); act(() => { window.dispatchEvent(new Event('online')) })
  await player.ready(); expect(mocks.repackage).toHaveBeenLastCalledWith(expect.objectContaining({ position: 60 }))
  player.unmount()
})

it('leaves a paused picture alone when its connection goes, and opens it again for Play', async () => {
  mocks.open.mockResolvedValue(file([sound('1', 'eng')]))
  const player = open(); await player.ready()
  act(() => player.result.current.pause()); act(() => mocks.fail(new SourceProblem('The network connection to the provider failed.', true)))
  await act(() => new Promise(resolve => setTimeout(resolve, 400)))
  expect(player.state()).toMatchObject({ status: 'ready', playing: false }); expect(mocks.repackage).toHaveBeenCalledOnce()
  await act(() => player.result.current.play()); await waitFor(() => expect(mocks.repackage).toHaveBeenCalledTimes(2))
  player.unmount()
})

it('shows Play instead of a failure when the browser wants a press first', async () => {
  mocks.open.mockResolvedValue('closed')
  video.play.mockRejectedValueOnce(new DOMException('', 'NotAllowedError'))
  const player = open(); await player.ready()
  expect(player.state()).toMatchObject({ status: 'ready', playing: false, error: null })
  await act(async () => player.result.current.toggle()); expect(player.state().playing).toBe(true)
  player.unmount()
})

it('stays paused when it was opened paused', async () => {
  mocks.open.mockResolvedValue('closed')
  const player = open(undefined, { autoPlay: false }); await player.ready()
  expect(video.play).not.toHaveBeenCalled(); expect(player.state().playing).toBe(false)
  player.unmount()
})

it('tells a real end from a video that stopped early', async () => {
  mocks.open.mockResolvedValue('closed')
  const player = open(); await player.ready()
  act(() => { player.element.currentTime = 985; player.element.dispatchEvent(new Event('ended')) })
  expect(player.onEnded).toHaveBeenCalledOnce(); expect(player.onProgressCommit).toHaveBeenLastCalledWith(985, 1000)
  act(() => { player.element.currentTime = 500; player.element.dispatchEvent(new Event('ended')) })
  expect(player.state()).toMatchObject({ status: 'error', error: 'The video stopped before the end.' }); expect(player.onEnded).toHaveBeenCalledOnce()
  player.unmount()
})

it('recognises a provider’s notice by its length, unless that is turned off', async () => {
  video.restore(); video = fakeVideo({ duration: 8 }); mocks.open.mockResolvedValue('closed')
  const providerStream = { name: 'Synthetic', description: '4 GB' }
  const player = open(undefined, { providerStream }); await waitFor(() => expect(player.state().error).toMatch(/provider notice/)); player.unmount()
  // The same notice in a file that has to be repackaged.
  mocks.open.mockResolvedValue(file([sound('1', 'eng')], { measure: async () => ({ duration: 8, start: 0 }) }))
  const repackaged = open(undefined, { providerStream }); await waitFor(() => expect(repackaged.state().error).toMatch(/provider notice/)); repackaged.unmount()
  mocks.open.mockResolvedValue('closed')
  useDeviceStore.setState({ detectPlaceholderClips: false })
  const allowed = open(undefined, { providerStream }); await allowed.ready(); allowed.unmount()
})

it('saves nothing when Back comes before the video opened', async () => {
  mocks.open.mockReturnValue(new Promise(() => {}))
  const player = open(); player.unmount()
  expect(player.onProgressCommit).not.toHaveBeenCalled(); expect(mocks.open.mock.calls[0][1].signal.aborted).toBe(true)
})
