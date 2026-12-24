import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { ToastProvider } from '@/components/ui/toast'
import { useAppStore } from '@/store/app-store'
import { fakeVideo } from '@/test/video'
import { StreamPlaybackPage } from '../stream-playback-page'
import type { FileAudio, OpenFile } from './web-source'

// The real page, preferences and web player. Only reading a file and feeding the browser are made up.
const mocks = vi.hoisted(() => ({ request: vi.fn(), plan: vi.fn(), setAudio: vi.fn(), open: vi.fn() }))
vi.mock('@/api/client', () => ({ apiRequest: mocks.request, ApiError: Error }))
vi.mock('@/lib/desktop', () => ({ desktopBridge: () => undefined }))
vi.mock('./web-source', async original => ({ ...await original<object>(), openFile: mocks.open }))
vi.mock('./web-remux', () => ({ videoType: async () => 'video/mp4', planAudio: mocks.plan, repackage: async ({ video, position }: { video: HTMLVideoElement; position: number }) => {
  video.src = 'blob:here'; video.currentTime = position
  return { ahead: () => 0, resumesAt: () => 0, stuck: () => false, seek: () => {}, setAudio: mocks.setAudio, close: () => {} }
} }))
const sound = (id: string, language: string, more: Partial<FileAudio> = {}): FileAudio => ({ id, language, label: language, default: false, track: { id, getCodecParameterString: async () => 'ec-3', getCodec: async () => 'eac3' } as unknown as FileAudio['track'], ...more })
const inside: Record<string, FileAudio[]> = {
  one: [sound('1', 'eng', { channels: 6, default: true }), sound('2', 'eng', { channels: 2, kind: 'commentary' }), sound('3', 'eng', { channels: 2, kind: 'description' }), sound('4', 'jpn', { channels: 2 })],
  two: [sound('1', 'jpn'), sound('2', 'eng', { default: true }), sound('9', 'eng', { kind: 'commentary' })],
  three: [sound('1', 'eng', { default: true }), sound('7', 'fra')],
}
const subtitles = ['eng', 'fra'].map(lang => ({ id: lang, lang, url: `https://example.test/${lang}.srt` }))
const streams = [{ url: 'https://example.test/one.mkv', title: '1080p\n20 GB', subtitles }, { url: 'https://example.test/two.mkv', title: '720p\n2 GB', subtitles }]
const defaults = {
  subtitles_enabled: true, subtitle_language: null, subtitle_delay_seconds: 0, subtitle_size: 1, subtitle_position: 0, subtitle_text_color: '#FFFFFF', subtitle_background_color: '#000000',
  subtitle_background_opacity: 0, subtitle_outline_color: '#000000', subtitle_outline_width: 1.5, subtitle_outline_style: 'outline', subtitle_font_family: 'sans-serif', subtitle_offset_x: 0,
  subtitle_offset_y: 0, playback_speed: 1, preferred_audio_language: null, preferred_audio_track_id: null,
}
let video: ReturnType<typeof fakeVideo>
// The page loads the player on demand, which can outlast a wait on a busy computer.
beforeAll(() => import('../player'))
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); video = fakeVideo()
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('VTTCue', class { constructor(readonly startTime: number, readonly endTime: number, readonly text: string) {} })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(`1\n00:00:00,000 --> 00:15:00,000\n${url.includes('fra') ? 'FRENCH' : 'ENGLISH'}\n`)))
  useAppStore.setState({ activeProfileId: 'web-tracks' })
  mocks.plan.mockImplementation(async (track: unknown) => ({ track, type: 'audio/mp4' }))
  mocks.open.mockImplementation(async (url: string): Promise<OpenFile> => ({
    container: 'video/x-matroska', audios: inside[/(one|two|three)/.exec(url)![1]], subtitles: null, recall: async () => {}, ranges: true, leave: () => {}, close: () => {}, measure: async () => ({ duration: 1000, start: 0 }),
    video: { getCodecParameterString: async () => 'avc1.640028', getCodec: async () => 'avc' } as unknown as OpenFile['video'],
  }))
  mocks.request.mockImplementation(async (path: string) => {
    if (path.includes('playback-settings')) return { settings: null }
    if (path.includes('player-defaults')) return defaults
    if (path.includes('player-override')) return {}
    if (path.includes('introdb')) return { enabled: false }
    if (path.includes('/settings/playback')) return { stream_action: 'internal', external_player_template: 'vlc://{url}' }
    if (path.includes('/watch-data/')) return { items: [], media_type: 'movie', media_id: 'film' }
    if (path === '/api/addons') return { items: [{ id: 'provider', manifest: { name: 'Provider', resources: ['stream'], types: ['movie'] } }] }
    if (path.includes('/streams/')) return { responses: [{ addon_id: 'provider', response: { streams } }] }
    if (path.includes('/subtitles/')) return { responses: [] }
    return { items: [] }
  })
})
afterEach(() => { video.restore(); vi.unstubAllGlobals(); vi.clearAllMocks(); useAppStore.setState({ activeProfileId: null }); localStorage.clear(); sessionStorage.clear() })

async function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(<QueryClientProvider client={client}><ToastProvider><StreamPlaybackPage media={{ id: 'film', type: 'movie', name: 'Film', raw: {} }} stream={streams[0]} target={{ mediaType: 'movie', mediaId: 'film', videoId: null }} onBack={() => {}} /></ToastProvider></QueryClientProvider>)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled(), { timeout: 4000 })
  return { close: () => { view.unmount(); client.clear() } }
}
const press = (element: Element) => act(async () => { fireEvent.click(element) })
async function tracks() {
  if (!screen.queryByRole('dialog', { name: 'Audio & subtitles' })) await press(screen.getByRole('button', { name: /^Audio & subtitles/ }))
  const panel = within(await screen.findByRole('dialog', { name: 'Audio & subtitles' }))
  return { panel, show: async (name: 'Audio' | 'Subtitles') => {
    const tab = panel.getByRole('tab', { name })
    await act(async () => { fireEvent.mouseDown(tab, { button: 0 }) })
    expect(tab).toHaveAttribute('aria-selected', 'true')
    return within(panel.getByRole('region', { name }))
  } }
}
const on = (region: { getAllByRole: (role: string, options: { pressed: boolean }) => HTMLElement[] }) => region.getAllByRole('button', { pressed: true }).map(button => button.getAttribute('aria-label') ?? button.textContent)

it('names the sound in a file, and keeps the kind, language and subtitles for another source but not their sync', async () => {
  const view = await show()
  const { panel, show: open } = await tracks(), audio = await open('Audio')
  expect(audio.getAllByRole('button').map(button => button.getAttribute('aria-label') ?? button.textContent)).toEqual(['English, 5.1', 'English, Stereo, commentary', 'English, Stereo, audio description', 'Japanese, Stereo'])
  await press(audio.getByRole('button', { name: 'English, Stereo, commentary' }))
  await waitFor(() => expect(mocks.setAudio).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ track: expect.objectContaining({ id: '2' }) })))
  const subtitles = await open('Subtitles')
  await press(subtitles.getByRole('button', { name: /^French|All languages/ }))
  if (subtitles.queryByRole('button', { name: /^French/, pressed: false })) await press(subtitles.getByRole('button', { name: /^French/ }))
  await screen.findByText('FRENCH'); expect(mocks.open).toHaveBeenCalledOnce()
  await press(panel.getByRole('button', { name: '0.5 seconds later' })); expect(panel.getByText('0.5 s later')).toBeInTheDocument()

  await press(screen.getByRole('button', { name: 'Sources' }))
  await press(await screen.findByRole('button', { name: /^Keeps buffering/ }))
  await waitFor(() => expect(mocks.open).toHaveBeenLastCalledWith(streams[1].url, expect.anything()))
  await waitFor(() => expect(mocks.setAudio).toHaveBeenLastCalledWith(expect.objectContaining({ track: expect.objectContaining({ id: '9' }) })))
  const next = await tracks()
  expect(on(await next.show('Subtitles'))).toEqual([expect.stringMatching(/^French/)]); expect(next.panel.getByText('No change')).toBeInTheDocument()
  expect(on(await next.show('Audio'))).toEqual([expect.stringMatching(/commentary/i)])
  view.close()
})

it('goes back to the sound that plays, and forgets the one the browser refused', async () => {
  mocks.plan.mockImplementation(async (track: { id: string }) => track.id === '4' ? null : { track, type: 'audio/mp4' })
  const view = await show(), audio = await (await tracks()).show('Audio'), saved = () => Object.entries(localStorage).filter(([key]) => key.includes('override')).map(([, value]) => value as string).join()
  await press(audio.getByRole('button', { name: 'Japanese, Stereo' }))
  await screen.findByText("This browser can't play that audio track")
  await waitFor(() => expect(on(audio)).toEqual(['English, 5.1'])); await waitFor(() => expect(saved()).not.toContain('jpn'))
  view.close()
})

it('goes back past every sound that was refused, however quickly they were tried', async () => {
  let answer = () => {}
  mocks.plan.mockImplementation((track: { id: string }) => track.id === '1' ? Promise.resolve({ track, type: 'audio/mp4' }) : track.id === '4' ? new Promise(resolve => { answer = () => resolve(null) }) : Promise.resolve(null))
  const view = await show(), audio = await (await tracks()).show('Audio'), saved = () => Object.entries(localStorage).filter(([key]) => key.includes('override')).map(([, value]) => value as string).join()
  await press(audio.getByRole('button', { name: 'Japanese, Stereo' })); expect(saved()).toContain('jpn')
  await press(audio.getByRole('button', { name: 'English, Stereo, commentary' })); await act(async () => answer())
  await waitFor(() => expect(on(audio)).toEqual(['English, 5.1'])); await waitFor(() => expect(saved()).not.toMatch(/jpn|commentary/))
  view.close()
})

it('still puts on the subtitles someone picks when their settings cannot be fetched', async () => {
  const answer = mocks.request.getMockImplementation()!
  mocks.request.mockImplementation(async (path: string) => { if (/player-(defaults|override)/.test(path)) throw new Error('offline'); return answer(path) })
  const view = await show(), subtitles = await (await tracks()).show('Subtitles')
  await press(subtitles.getByRole('button', { name: /^English/ })); await screen.findByText('ENGLISH')
  view.close()
})

it('lends the subtitles that are on to an iPhone’s fullscreen, moved as far as in the panel', async () => {
  const cues: Array<{ startTime: number; endTime: number; text: string }> = [], track = { mode: 'disabled', cues, addCue: (cue: typeof cues[number]) => cues.push(cue), removeCue: (cue: typeof cues[number]) => cues.splice(cues.indexOf(cue), 1) }
  Object.defineProperty(HTMLMediaElement.prototype, 'addTextTrack', { configurable: true, value: () => track })
  const view = await show(), { panel, show: open } = await tracks(), subtitles = await open('Subtitles'), element = document.querySelector('video')!
  await press(subtitles.getByRole('button', { name: /^English/ })); await screen.findByText('ENGLISH')
  await press(panel.getByRole('button', { name: '0.5 seconds later' })); expect(cues).toEqual([])
  act(() => { element.dispatchEvent(new Event('webkitbeginfullscreen')) })
  expect(track.mode).toBe('showing'); expect(cues).toMatchObject([{ startTime: .5, endTime: 900.5, text: 'ENGLISH' }])
  await press(subtitles.getByRole('button', { name: 'Off' })); expect(cues).toEqual([]); expect(track.mode).toBe('disabled')
  view.close()
})

it('changes to a source with a language this one lacks, and goes back to the old choice when it is not there', async () => {
  const answer = mocks.request.getMockImplementation()!, three = 'https://example.test/three.mkv'
  mocks.request.mockImplementation(async (path: string) => path.includes('/streams/') ? { responses: [{ addon_id: 'provider', response: { streams: [streams[0], { url: three, title: 'Film 2024 1080p English French Italian\n5 GB' }] } }] } : answer(path))
  const view = await show(), { panel, show: open } = await tracks()
  await open('Audio')
  const elsewhere = within(await panel.findByRole('region', { name: 'From another source' }))
  expect(elsewhere.getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual(['French, 1080p, 5.0 GB', 'Italian, 1080p, 5.0 GB'])
  await press(elsewhere.getByRole('button', { name: /^French/ }))
  await waitFor(() => expect(mocks.open).toHaveBeenLastCalledWith(three, expect.anything()))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Audio & subtitles' })).not.toBeInTheDocument())
  await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled())
  const next = await tracks()
  expect(on(await next.show('Audio'))).toEqual(['French'])
  view.close()
})

it('says when a source turns out not to have the language, and keeps what was on before', async () => {
  const answer = mocks.request.getMockImplementation()!, three = 'https://example.test/three.mkv'
  mocks.request.mockImplementation(async (path: string) => path.includes('/streams/') ? { responses: [{ addon_id: 'provider', response: { streams: [streams[0], { url: three, title: 'Film 2024 1080p English\n💬 Italian\n5 GB', subtitles }] } }] } : answer(path))
  const view = await show(), { panel, show: open } = await tracks(), list = await open('Subtitles')
  await press(list.getByRole('button', { name: /^English/ })); await screen.findByText('ENGLISH')
  await press(await panel.findByRole('button', { name: 'Italian, 1080p, 5.0 GB' }))
  await waitFor(() => expect(mocks.open).toHaveBeenLastCalledWith(three, expect.anything()))
  await screen.findByText('No Italian subtitles found in that source', undefined, { timeout: 5000 })
  await screen.findByText('ENGLISH')
  view.close()
})

it('finds the language inside the file of the other source, and offers no other source for it then', async () => {
  const answer = mocks.request.getMockImplementation()!, open = mocks.open.getMockImplementation()!, three = 'https://example.test/three.mkv'
  const watch = (show: (cues: object[]) => void) => { show([{ start: 0, end: 900, text: 'ITALIANO' }]); return () => {} }
  const inFile = [{ id: '3', label: 'ita', language: 'ita', forced: false, hearing: false, text: true, url: 'in-file:9/3', watch }]
  mocks.open.mockImplementation(async (url: string) => ({ ...await open(url), ...url === three && { subtitles: { tracks: inFile, shift: 0, watched: true } } }))
  mocks.request.mockImplementation(async (path: string) => path.includes('/streams/') ? { responses: [{ addon_id: 'provider', response: { streams: [streams[0], { url: three, title: 'Film 2024 1080p English\n💬 Italian\n5 GB', subtitles }, { ...streams[1], title: 'Film 2024 720p English\n💬 Italian German\n2 GB' }] } }] } : answer(path))
  const view = await show(), first = await tracks(), list = await first.show('Subtitles')
  await press(list.getByRole('button', { name: /^English/ })); await screen.findByText('ENGLISH')
  await press(await first.panel.findByRole('button', { name: 'Italian, 1080p, 5.0 GB' }))
  await screen.findByText('ITALIANO', undefined, { timeout: 5000 })
  const next = await tracks(), now = await next.show('Subtitles')
  expect(on(now)).toEqual(['Italian, In this file'])
  const others = within(await next.panel.findByRole('region', { name: 'From another source' }))
  expect(others.getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual(['German, 720p, 2.0 GB'])
  await act(() => new Promise(resolve => setTimeout(resolve, 3300)))
  expect(screen.queryByText(/^No Italian/)).toBeNull(); expect(screen.getByText('ITALIANO')).toBeInTheDocument()
  view.close()
}, 15_000)

/** Asks for Italian subtitles from the second source, with English ones on. */
async function askItalian(more: object = {}, others: object[] = []) {
  const answer = mocks.request.getMockImplementation()!, three = 'https://example.test/three.mkv'
  mocks.request.mockImplementation(async (path: string) => path.includes('/streams/') ? { responses: [{ addon_id: 'provider', response: { streams: [streams[0], { url: three, title: 'Film 2024 1080p English\n💬 Italian\n5 GB', subtitles, ...more }, ...others] } }] } : answer(path))
  const view = await show(), { panel, show: open } = await tracks(), list = await open('Subtitles')
  await press(list.getByRole('button', { name: /^English/ })); await screen.findByText('ENGLISH')
  const row = await panel.findByRole('button', { name: 'Italian, 1080p, 5.0 GB' })
  return { view, three, ask: () => press(row) }
}
const savedSubtitles = () => JSON.parse(localStorage.getItem('wadi.playback.web-tracks.subtitles.movie.film')!) as { language: string }

it('brings back the old subtitles when the other source fails and the first one takes over again', async () => {
  const { view, three, ask } = await askItalian(), open = mocks.open.getMockImplementation()!
  mocks.open.mockImplementation(async (url: string) => { if (url === three) throw new Error('gone'); return open(url) })
  await ask()
  await waitFor(() => expect(mocks.open).toHaveBeenCalledWith(three, expect.anything()))
  await waitFor(() => expect(mocks.open).toHaveBeenLastCalledWith(streams[0].url, expect.anything()), { timeout: 4000 })
  await screen.findByText('ENGLISH', undefined, { timeout: 5000 })
  expect(savedSubtitles().language).toBe('eng'); expect(screen.queryByText(/^No Italian/)).toBeNull()
  view.close()
}, 15_000)

it('does not take signs in a language for its subtitles', async () => {
  const { view, ask } = await askItalian({ subtitles: [...subtitles, { id: 'ita', lang: 'ita', label: 'Signs', url: 'https://example.test/ita.srt' }] })
  await ask()
  await screen.findByText('No Italian subtitles found in that source', undefined, { timeout: 5000 })
  await screen.findByText('ENGLISH')
  view.close()
}, 15_000)

it('keeps the old choice when someone leaves before the language turned up', async () => {
  const { view, three, ask } = await askItalian()
  await ask()
  await waitFor(() => expect(mocks.open).toHaveBeenLastCalledWith(three, expect.anything()))
  expect(savedSubtitles().language).toBe('it')
  view.close()
  expect(savedSubtitles().language).toBe('eng')
})

it('goes back past every language that was asked for and not found', async () => {
  const { view, three, ask } = await askItalian({}, [{ ...streams[1], title: 'Film 2024 720p English\n💬 German\n2 GB' }])
  await ask()
  await waitFor(() => expect(mocks.open).toHaveBeenLastCalledWith(three, expect.anything()))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled())
  const { panel, show: open } = await tracks(); await open('Subtitles')
  await press(await panel.findByRole('button', { name: 'German, 720p, 2.0 GB' }))
  await screen.findByText('No German subtitles found in that source', undefined, { timeout: 5000 })
  await screen.findByText('ENGLISH'); expect(savedSubtitles().language).toBe('eng')
  view.close()
}, 15_000)

it('keeps something picked during the check', async () => {
  const { view, three, ask } = await askItalian()
  await ask()
  await waitFor(() => expect(mocks.open).toHaveBeenLastCalledWith(three, expect.anything()))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled())
  await press((await (await tracks()).show('Subtitles')).getByRole('button', { name: /^French/ })); await screen.findByText('FRENCH')
  await act(() => new Promise(resolve => setTimeout(resolve, 3300)))
  expect(screen.getByText('FRENCH')).toBeInTheDocument(); expect(screen.queryByText(/^No Italian/)).toBeNull()
  view.close(); expect(savedSubtitles().language).toBe('fra')
}, 15_000)
