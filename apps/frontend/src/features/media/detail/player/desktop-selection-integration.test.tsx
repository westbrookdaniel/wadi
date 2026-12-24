import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { ToastProvider } from '@/components/ui/toast'
import { StreamPlaybackPage } from '../stream-playback-page'
import { useAppStore } from '@/store/app-store'
import type { DesktopBridge } from '@/lib/desktop'

// Real page, device preferences and desktop session hook; only external API/IPC
// and jsdom's unavailable HLS/media decoder boundaries use synthetic fixtures.
const mocks = vi.hoisted(() => ({ request: vi.fn(), starts: [] as Array<{ audio: string | null }> }))
vi.mock('@/api/client', () => ({ apiRequest: mocks.request, ApiError: Error }))
vi.mock('hls.js', () => ({ default: class {
  static Events = { MANIFEST_PARSED: 'ready', ERROR: 'error' }
  listeners = new Map<string, () => void>()
  on(event: string, callback: () => void) { this.listeners.set(event, callback) }
  loadSource() {}
  attachMedia() { queueMicrotask(() => this.listeners.get('ready')?.()) }
  destroy() {}
} }))
const defaults = {
  subtitles_enabled: true, subtitle_language: null, subtitle_delay_seconds: 0, subtitle_size: 1,
  subtitle_position: 0, subtitle_text_color: '#FFFFFF', subtitle_background_color: '#000000',
  subtitle_background_opacity: 0, subtitle_outline_color: '#000000', subtitle_outline_width: 1.5,
  subtitle_outline_style: 'outline', subtitle_font_family: 'sans-serif', subtitle_offset_x: 0,
  subtitle_offset_y: 0, playback_speed: 1, preferred_audio_language: null, preferred_audio_track_id: null,
}
// The page loads the player on demand, which can outlast a wait on a busy computer.
beforeAll(() => import('../player'))
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); mocks.starts = []
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  useAppStore.setState({ activeProfileId: 'selector-profile' })
  const paused = new WeakMap<HTMLMediaElement, boolean>()
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(function(this: HTMLMediaElement) { return paused.get(this) ?? true })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function(this: HTMLMediaElement) { paused.set(this, false); this.dispatchEvent(new Event('play')); this.dispatchEvent(new Event('playing')) })
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function(this: HTMLMediaElement) { paused.set(this, true); this.dispatchEvent(new Event('pause')) })
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  mocks.request.mockImplementation(async (url: string) => {
    if (url.startsWith('/api/watch-data')) return { media_type: 'movie', media_id: 'selector-film', items: [] }
    if (url.includes('player-defaults')) return defaults
    if (url.includes('player-override')) return {}
    if (url.includes('introdb')) return { enabled: false }
    if (url.includes('subtitles')) return { responses: [] }
    if (url.includes('playback')) return { stream_action: 'internal', external_player_template: 'vlc://{url}' }
    return { items: [] }
  })
  window.wadiDesktop = { media: async (action, payload) => {
    if (action === 'resource') return (payload as { url: string }).url
    if (action !== 'start') return { error: null }
    const input = payload as { id: string; position: number; audio: string | null }
    mocks.starts.push({ audio: input.audio })
    return { id: input.id, url: 'http://127.0.0.1/session/index.m3u8', duration: 180, offset: input.position,
      mode: 'audio', hasVideo: true, hasAudio: true, selectedAudioTrackId: input.audio ?? '1',
      audioTracks: [{ id: '1', label: 'English audio', language: 'eng' }, { id: '2', label: 'Japanese audio', language: 'jpn' }, { id: '3', label: 'English commentary', language: 'eng' }] }
  } } as DesktopBridge
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(`1\n00:00:00,000 --> 00:03:00,000\n${url.includes('french') ? 'FRENCH QA CAPTION' : url.includes('english-alt') ? 'ENGLISH ALT QA CAPTION' : 'ENGLISH QA CAPTION'}\n`)))
})
afterEach(() => { delete window.wadiDesktop; vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear(); useAppStore.setState({ activeProfileId: null }) })
function showPlayer() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const view = render(<QueryClientProvider client={client}><ToastProvider><StreamPlaybackPage media={{ id: 'selector-film', type: 'movie', name: 'Selector film', raw: {} }} target={{ mediaType: 'movie', mediaId: 'selector-film', videoId: null }} stream={{ url: 'https://example.invalid/film.mkv', subtitles: [{ id: 'en', lang: 'eng', url: 'https://example.invalid/english.srt' }, { id: 'fr', lang: 'fra', url: 'https://example.invalid/french.srt' }, { id: 'en-alt', lang: 'eng', url: 'https://example.invalid/english-alt.srt' }] }} onBack={() => {}} /></ToastProvider></QueryClientProvider>)
  return { refreshSubtitleOptions() { client.setQueriesData({ queryKey: ['subtitles'] }, [{ id: 'addon-fr', lang: 'fra', url: 'https://example.invalid/french-addon.srt', addon_id: 'synthetic-addon' }]) }, close() { view.unmount(); client.clear() } }
}
function pointerClick(element: Element) { fireEvent.pointerDown(element); fireEvent.pointerUp(element); fireEvent.click(element) }
const panel = async () => within(await screen.findByRole('dialog', { name: 'Audio & subtitles' }))
async function openPanel() { pointerClick(await screen.findByRole('button', { name: /^Audio & subtitles/ })); return panel() }
it('desktop real preferences and session hook permit repeated audio choices, and keep each for its language and kind', async () => {
  const view = showPlayer()
  try {
    await waitFor(() => expect(mocks.starts).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled())
    const dialog = await openPanel()
    fireEvent.mouseDown(dialog.getByRole('tab', { name: 'Audio' }), { button: 0 })
    const audio = within(dialog.getByRole('region', { name: 'Audio' }))
    for (const [name, id] of [['Japanese', '2'], ['English, Commentary', '3'], ['English', '1'], ['English, Commentary', '3'], ['Japanese', '2']] as const) {
      pointerClick(audio.getByRole('button', { name }))
      await waitFor(() => expect(mocks.starts.at(-1)?.audio).toBe(id))
      expect(audio.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true')
      await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled())
    }
    const saved = JSON.parse(localStorage.getItem(JSON.stringify(['wadi.device.override.v1', 'selector-profile', 'movie', 'selector-film']))!)
    expect(saved).toEqual({ preferred_audio_language: 'jpn', preferred_audio_kind: 'main', preferred_audio_track_id: '2', preferred_audio_source: expect.any(String) })
    expect(JSON.stringify(saved)).not.toContain('example.invalid')
  } finally { view.close() }
})
it('desktop real preferences permit French/English/off/on subtitle UI choices without locking', async () => {
  const view = showPlayer()
  try {
    await waitFor(() => expect(mocks.starts).toHaveLength(1))
    const subtitles = within((await openPanel()).getByRole('region', { name: 'Subtitles' }))
    pointerClick(subtitles.getByRole('button', { name: '2 tracks in English' }))
    const english = within(subtitles.getByRole('group', { name: 'English tracks' }))
    const choices = { french: () => subtitles.getByRole('button', { name: /^French/ }), first: () => english.getByRole('button', { name: 'With this source' }), second: () => english.getByRole('button', { name: 'With this source 2' }) }
    for (const [choice, caption] of [['french', 'FRENCH QA CAPTION'], ['second', 'ENGLISH ALT QA CAPTION'], ['first', 'ENGLISH QA CAPTION'], ['second', 'ENGLISH ALT QA CAPTION'], ['french', 'FRENCH QA CAPTION']] as const) {
      await act(async () => pointerClick(choices[choice]()))
      await waitFor(() => expect(screen.getByText(caption)).toBeInTheDocument())
      act(() => view.refreshSubtitleOptions())
      await waitFor(() => expect(screen.getByText(caption)).toBeInTheDocument())
    }
    await act(async () => pointerClick(subtitles.getByRole('button', { name: 'Off' })))
    await waitFor(() => expect(screen.queryByText('FRENCH QA CAPTION')).not.toBeInTheDocument())
    await act(async () => pointerClick(choices.second()))
    await waitFor(() => expect(screen.getByText('ENGLISH ALT QA CAPTION')).toBeInTheDocument())
  } finally { view.close() }
})

it('tries the next track in a language when one does not load, and marks the one that failed', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('english.srt') ? new Response('', { status: 404 }) : new Response('1\n00:00:00,000 --> 00:03:00,000\nSECOND FILE\n')))
  const view = showPlayer()
  try {
    const subtitles = within((await openPanel()).getByRole('region', { name: 'Subtitles' }))
    await act(async () => pointerClick(subtitles.getByRole('button', { name: /^English/ })))
    await waitFor(() => expect(screen.getByText('SECOND FILE')).toBeInTheDocument())
    pointerClick(subtitles.getByRole('button', { name: '2 tracks in English' }))
    expect(subtitles.getByRole('button', { name: "With this source, Couldn't load" })).toHaveAttribute('aria-pressed', 'false')
    expect(subtitles.getByRole('button', { name: 'With this source 2' })).toHaveAttribute('aria-pressed', 'true')
  } finally { view.close() }
})

it('moves subtitles by a step, says by how much, and undoes it', async () => {
  const view = showPlayer()
  try {
    const dialog = await openPanel()
    await act(async () => pointerClick(dialog.getByRole('button', { name: /^French/ })))
    const subtitles = within(dialog.getByRole('region', { name: 'Subtitles' }))
    const sync = within(dialog.getByRole('region', { name: 'Out of sync?' }))
    expect(sync.getByRole('status')).toHaveTextContent('No change')
    pointerClick(sync.getByRole('button', { name: '0.5 seconds later' }))
    pointerClick(sync.getByRole('button', { name: '0.1 seconds later' }))
    expect(sync.getByRole('status')).toHaveTextContent('0.6 s later')
    // It belongs to that file, so another starts without it.
    await act(async () => pointerClick(subtitles.getByRole('button', { name: /^English/ })))
    expect(sync.getByRole('status')).toHaveTextContent('No change')
    await act(async () => pointerClick(dialog.getByRole('button', { name: /^French/ })))
    expect(sync.getByRole('status')).toHaveTextContent('0.6 s later')
    pointerClick(sync.getByRole('button', { name: 'Reset' }))
    expect(sync.getByRole('status')).toHaveTextContent('No change')
  } finally { view.close() }
})

it('resets to an older default between two steps', async () => {
  localStorage.setItem('wadi.device.player.v1', JSON.stringify({ ...defaults, subtitle_delay_seconds: .25 }))
  const view = showPlayer()
  try {
    const dialog = await openPanel()
    await act(async () => pointerClick(dialog.getByRole('button', { name: /^French/ })))
    const sync = within(dialog.getByRole('region', { name: 'Out of sync?' }))
    pointerClick(sync.getByRole('button', { name: '0.5 seconds later' }))
    pointerClick(sync.getByRole('button', { name: 'Reset' }))
    expect(sync.queryByRole('button', { name: 'Reset' })).not.toBeInTheDocument()
  } finally { view.close() }
})

it('shows one panel at a time beside the video', async () => {
  const view = showPlayer()
  try {
    await openPanel()
    pointerClick(screen.getByRole('button', { name: 'Sources' }))
    await screen.findByRole('dialog', { name: 'Sources' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Audio & subtitles' })).not.toBeInTheDocument())
    await openPanel()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sources' })).not.toBeInTheDocument())
  } finally { view.close() }
})

it('says when another source only has the language as pictures, and goes back to the old subtitles', async () => {
  const answer = mocks.request.getMockImplementation()!, start = window.wadiDesktop!.media
  mocks.request.mockImplementation(async (url: string) => url === '/api/addons' ? { items: [{ id: 'provider', manifest: { name: 'Provider', resources: ['stream'], types: ['movie'] } }] }
    : url.includes('/streams/') ? { responses: [{ addon_id: 'provider', response: { streams: [{ url: 'https://example.invalid/other.mkv', title: 'Film 2024 1080p English\n💬 Italian', subtitles: [{ id: 'en', lang: 'eng', url: 'https://example.invalid/english.srt' }] }] } }] } : answer(url))
  window.wadiDesktop!.media = async (action, payload) => {
    const session = await start(action, payload)
    return action === 'start' && mocks.starts.length > 1 ? { ...session as object, subtitles: [{ id: 'p', label: '', language: 'ita', forced: false, text: false, url: null }] } : session
  }
  const view = showPlayer()
  try {
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled())
    const dialog = await openPanel()
    await act(async () => pointerClick(dialog.getByRole('button', { name: /^English/ })))
    await screen.findByText('ENGLISH QA CAPTION')
    await act(async () => pointerClick(await dialog.findByRole('button', { name: 'Italian, 1080p' })))
    await screen.findByText("The Italian subtitles in that source are pictures, which can't be shown here", undefined, { timeout: 5000 })
    await screen.findByText('ENGLISH QA CAPTION')
  } finally { view.close() }
}, 15_000)
