import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAutoPlayback } from '@/store/auto-playback'
import { SourceList } from './source-list'
import type { PlayableStream } from './types'
import type { Sources } from './use-streams'
import { MediaDetailPage } from './index'
import type { MediaPreview } from '@/api/types'

const request = vi.fn()
vi.mock('@/components/dialogs', () => ({ useDialogManager: () => ({ openDialog: vi.fn() }) }))
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => request(...args), ApiError: class extends Error {} }))
const streams = [{ title: '1080p Synthetic A', url: 'https://example.invalid/a.webm' }, { title: '720p Synthetic B', url: 'https://example.invalid/b.webm' }]
const movie: MediaPreview = { type: 'movie', id: 'film-a', name: 'Synthetic film', description: 'A generated test film', raw: {} }
const series: MediaPreview = { type: 'series', id: 'show-a', name: 'Synthetic show', raw: { videos: [{ id: 'episode-a', title: 'Pilot', season: 1, episode: 1 }, { id: 'episode-b', title: 'Second', season: 1, episode: 2 }] } }
function Page(props: Omit<ComponentProps<typeof MediaDetailPage>, 'onOpenMedia' | 'onMakeChannel'>) {
  const [episode, setEpisode] = useState<string | null>()
  return <TooltipProvider><MediaDetailPage {...props} preferredVideoId={episode} onSeriesSelectionChange={next => setEpisode(next.episodeId)} onOpenMedia={() => {}} onMakeChannel={() => {}} /></TooltipProvider>
}
function client() { return new QueryClient({ defaultOptions: { queries: { retry: false } } }) }
const response = (data = streams) => ({ responses: [{ addon_id: 'synthetic', response: { streams: data } }], items: [{ id: 'synthetic', manifest: { name: 'Synthetic', resources: ['stream'], types: ['movie', 'series'] } }] })
// The viewer never scrolls down to what is like the title.
beforeEach(() => { vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); request.mockReset(); useAutoPlayback.getState().reset(); localStorage.clear(); vi.restoreAllMocks() })

it.each([[false, false], [true, false], [true, true]])('keeps movie details with auto-select=%s and legacy skip=%s until a stream is clicked', async (enabled, skipSelection) => {
  request.mockResolvedValue(response()); useAutoPlayback.getState().update({ enabled, skipSelection })
  const play = vi.fn(), back = vi.fn()
  render(<QueryClientProvider client={client()}><Page media={movie} onPlay={play} onBack={back} /></QueryClientProvider>)
  expect(screen.getByLabelText('Synthetic film details')).toBeInTheDocument()
  expect(screen.getByText(movie.description!)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Watch' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'See streams' })).not.toBeInTheDocument()
  const stream = await screen.findByRole('button', { name: /^720p Synthetic B/ })
  expect(play).not.toHaveBeenCalled()
  stream.focus(); await userEvent.keyboard('{Enter}')
  expect(play).toHaveBeenCalledOnce()
  expect(play.mock.calls[0][0].url).toBe(streams[1].url)
  expect(play.mock.calls[0][1]).toMatchObject({ mediaId: movie.id, videoId: null })
  await userEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(back).toHaveBeenCalledOnce()
})

const addon = (id: string) => ({ id, source_url: '', transport: 'http', manifest: { name: id }, config: null, installed_at: '', updated_at: '' })
const sourcesOf = (data: PlayableStream[], patch: Partial<Sources> = {}, states: Record<string, 'searching' | 'failed'> = {}): Sources => ({
  data, isFetching: false, isSearching: Object.values(states).includes('searching'), isSuccess: true, isError: false, error: null, refetch: async () => {},
  addons: [...new Set([...data.map(stream => stream.addon_id ?? ''), ...Object.keys(states)])].filter(Boolean).map(id => ({ addon: addon(id), name: id, state: states[id] ?? 'done', message: states[id] === 'failed' ? 'Timed out' : null, onRetry: vi.fn() })), ...patch,
} as Sources)
const source = (title: string, patch: object = {}): PlayableStream => ({ addon_id: 'Aurora', title, url: `https://example.invalid/${encodeURIComponent(title)}`, ...patch })
function list(first: Sources, props: Partial<Parameters<typeof SourceList>[0]> = {}) {
  const onPlay = vi.fn(), qc = client()
  const page = (sources: Sources) => <QueryClientProvider client={qc}><SourceList sources={sources} onPlay={onPlay} {...props} /></QueryClientProvider>
  const view = render(page(first))
  return { ...view, onPlay, show: (sources: Sources) => view.rerender(page(sources)) }
}
const rowNames = (within_: HTMLElement = document.body) => [...within_.querySelectorAll('[data-source]')].map(row => row.getAttribute('aria-label'))

it('handles loading, errors/retry, empty and unavailable sources without launching', async () => {
  const refetch = vi.fn(async () => {})
  const view = list(sourcesOf([], {}, { Aurora: 'searching' }))
  expect(screen.getByRole('status', { name: 'Loading sources' })).toBeInTheDocument()
  view.show(sourcesOf([], { error: new Error('Server unavailable'), refetch: refetch as unknown as Sources['refetch'] }))
  expect(screen.getByRole('alert')).toHaveTextContent('Server unavailable')
  await userEvent.click(screen.getByRole('button', { name: 'Retry' })); expect(refetch).toHaveBeenCalledOnce()
  view.show(sourcesOf([])); expect(screen.getByText('No sources found')).toBeInTheDocument()
  view.show(sourcesOf([], {}, { Aurora: 'failed' })); expect(screen.getByText('No sources loaded')).toBeInTheDocument()
  act(() => onlineManager.setOnline(false)); expect(screen.getByText('You’re offline')).toBeInTheDocument(); act(() => onlineManager.setOnline(true))
  view.show(sourcesOf([source('Broken source', { url: '' })]))
  const broken = screen.getByRole('button', { name: /Broken source.*Unavailable/ })
  expect(broken).toBeDisabled(); await userEvent.click(broken)
  expect(view.onPlay).not.toHaveBeenCalled()
})

it('groups by resolution, in plain words, with only what is known', () => {
  list(sourcesOf([
    source('Paper Lanterns 2024 2160p WEB-DL HDR10 Atmos 5.1 English 16.9 GB'), source('Paper Lanterns 2024 1080p BluRay x264 DTS 5.1 9.8 GB'),
    source('Paper Lanterns 2024 1080p WEB-DL HEVC AAC 2.0 English French German 2.6 GB'), source('Lantern Night, first cut'),
  ]))
  expect(screen.getAllByRole('region').map(group => [group.getAttribute('aria-label'), rowNames(group)])).toEqual([
    ['4K', ['WEB-DL HDR10, Atmos 5.1, English, 16.9 GB, from Aurora']],
    ['1080p', ['Blu-ray, DTS 5.1, 9.8 GB, from Aurora', 'WEB-DL HEVC, Stereo, English, French +1, 2.6 GB, from Aurora']],
    ['Other', ['Lantern Night, first cut, from Aurora']],
  ])
  expect(document.body.innerHTML).not.toContain('example.invalid')
})

it('tells apart sources that read the same', () => {
  const same = (group: string) => source(`Paper.Lanterns.2024.1080p.WEB-DL.H264-${group}.mkv`)
  list(sourcesOf([same('ALPHA'), same('BRAVO'), source('Paper Lanterns 720p', { url: 'https://example.invalid/1' }), source('Paper Lanterns 720p', { url: 'https://example.invalid/2' })]))
  expect(rowNames()).toEqual(['WEB-DL, ALPHA, from Aurora', 'WEB-DL, BRAVO, from Aurora', 'Paper Lanterns 720p, No. 1, from Aurora', 'Paper Lanterns 720p, No. 2, from Aurora'])
})

it('keeps the raw name behind a details button, with its link to copy', async () => {
  const writeText = vi.fn(async () => {})
  const raw = 'Paper.Lanterns.2024.1080p.WEB-DL.mkv'
  list(sourcesOf([source(raw, { name: '[RD+] Aurora' })]))
  const user = userEvent.setup()
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  expect(screen.queryByText(raw)).toBeNull()
  const details = screen.getByRole('button', { name: 'Details of WEB-DL' })
  await user.click(details)
  expect(details).toHaveAttribute('aria-expanded', 'true'); expect(screen.getByText(raw)).toBeVisible(); expect(screen.getByText('[RD+] Aurora')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Copy link' }))
  expect(writeText).toHaveBeenCalledWith(`https://example.invalid/${encodeURIComponent(raw)}`)
  await user.click(details); expect(screen.queryByText(raw)).toBeNull()
  fireEvent.contextMenu(screen.getByRole('button', { name: /^WEB-DL/ })); expect(screen.getByText(raw)).toBeVisible()
})

it('shows each addon as a chip that filters, waits or retries', async () => {
  const sources = sourcesOf([source('1080p WEB-DL'), source('720p WEB-DL', { addon_id: 'Beacon' })], {}, { Cinder: 'searching', Harbour: 'failed' })
  list(sources)
  const chips = within(screen.getByRole('group', { name: 'Show sources from' }))
  expect(chips.getAllByRole('button').map(chip => chip.getAttribute('aria-label'))).toEqual(['All addons, 2 sources', 'Aurora, 1 source', 'Beacon, 1 source', 'Cinder, still searching', 'Retry Harbour'])
  await userEvent.click(chips.getByRole('button', { name: /Beacon/ }))
  expect(rowNames()).toEqual(['WEB-DL, from Beacon'])
  await userEvent.click(chips.getByRole('button', { name: /Cinder/ })); expect(rowNames()).toHaveLength(1)
  await userEvent.click(chips.getByRole('button', { name: /All addons/ })); expect(rowNames()).toHaveLength(2)
  await userEvent.click(chips.getByRole('button', { name: 'Retry Harbour' }))
  expect(sources.addons.at(-1)?.onRetry).toHaveBeenCalledOnce()
  expect(screen.getByRole('alert')).toHaveTextContent('Harbour: Timed out')
})

it('folds away what has to download first, and calls nothing else slow', async () => {
  const { onPlay } = list(sourcesOf([source('1080p WEB-DL', { name: '[RD download]' }), source('1080p BluRay'), source('720p WEB-DL', { name: '[RD+]' })]))
  expect(rowNames()).toEqual(['Blu-ray, from Aurora', 'WEB-DL, from Aurora'])
  const fold = screen.getByRole('button', { name: /Need to download first/ })
  expect(fold).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(fold); await userEvent.click(screen.getByRole('button', { name: /^1080p WEB-DL/ }))
  expect(onPlay).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: '[RD download]' }))
})

describe('with Wadi picking', () => {
  const settings = (patch: object = {}) => useAutoPlayback.getState().update({ enabled: true, ...patch })
  const best = () => document.querySelector('[data-best] [data-source]')?.getAttribute('aria-label')

  it('puts one source first with one reason, and starts nothing by itself', async () => {
    settings({ skipSelection: true, preferredAddon: 'Beacon' })
    const { onPlay } = list(sourcesOf([source('2160p WEB-DL'), source('1080p WEB-DL 4 GB', { addon_id: 'Beacon' })]))
    expect(best()).toBe('1080p WEB-DL, 4.0 GB, From the addon you prefer, from Beacon')
    // It isn't listed a second time.
    expect(rowNames()).toHaveLength(2)
    expect(onPlay).not.toHaveBeenCalled()
    await userEvent.click(document.querySelector('[data-best] [data-source]')!); expect(onPlay).toHaveBeenCalledOnce()
  })
  it('lists what a rule hides in its own fold, still there to play', async () => {
    settings({ maxResolution: 1080 })
    const { onPlay } = list(sourcesOf([source('2160p WEB-DL'), source('1080p WEB-DL')]))
    expect(rowNames()).toEqual(['1080p WEB-DL, From Aurora, from Aurora'])
    await userEvent.click(screen.getByRole('button', { name: /Hidden by your rules/ }))
    await userEvent.click(screen.getByRole('button', { name: /^4K WEB-DL/ })); expect(onPlay).toHaveBeenCalledOnce()
  })
  it('says so when the rules hide everything, with the way to change them', async () => {
    settings({ excludedWords: 'paper' })
    const root = createRootRoute({ component: () => <SourceList sources={sourcesOf([source('Paper 1080p'), source('Paper 720p')])} onPlay={vi.fn()} /> })
    render(<QueryClientProvider client={client()}><RouterProvider router={createRouter({ routeTree: root, history: createMemoryHistory() })} /></QueryClientProvider>)
    expect(await screen.findByText('Your rules hide all 2 sources')).toBeVisible()
    expect(screen.getByRole('link', { name: 'change your rules' })).toHaveAttribute('href', '/settings/playback/fine-tuning')
  })
  it('never picks a torrent or another app, but lists them', () => {
    settings()
    list(sourcesOf([source('1080p WEB-DL', { url: undefined, infoHash: 'abc' }), source('720p WEB-DL', { url: undefined, externalUrl: 'https://example.invalid/app' })]))
    expect(best()).toBeUndefined(); expect(screen.getByText('Nothing here for Wadi to pick')).toBeVisible()
    expect(rowNames()).toEqual(['WEB-DL, Torrent, from Aurora', 'WEB-DL, Opens in another app, from Aurora'])
  })
  it('keeps focus, and the first choice, when slower addons answer', () => {
    settings({ preferredResolution: 1080 })
    const first = source('1080p WEB-DL', { name: '[RD+]' }), other = source('720p WEB-DL')
    const view = list(sourcesOf([first, other], {}, { Beacon: 'searching' }))
    expect(best()).toMatch(/^1080p WEB-DL/)
    const row = document.querySelector<HTMLElement>('section [data-source]')!
    row.focus()
    view.show(sourcesOf([source('720p BluRay English', { addon_id: 'Beacon' }), source('1080p BluRay', { addon_id: 'Beacon', name: '[RD+]' }), { ...first }, { ...other }]))
    expect(row).toHaveFocus(); expect(row).toHaveAccessibleName(/^WEB-DL/)
    expect(best()).toMatch(/^1080p WEB-DL/)
  })
  it('leaves the list where it is when the choice comes after it', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    settings()
    const streams = [source('1080p WEB-DL'), source('720p WEB-DL')]
    const view = list(sourcesOf(streams, {}, { Beacon: 'searching' }))
    expect(best()).toBeUndefined()
    const before = rowNames()
    view.show(sourcesOf(streams)); expect(best()).toMatch(/^1080p/)
    expect(rowNames().slice(1)).toEqual(before)
  })
})

it('keeps every source in the list when it is filtered where nothing is put first, as beside the video', async () => {
  useAutoPlayback.getState().update({ enabled: true })
  list(sourcesOf([source('1080p WEB-DL'), source('720p WEB-DL')]), { best: false })
  await userEvent.click(screen.getByRole('button', { name: 'Aurora, 2 sources' }))
  expect(rowNames()).toHaveLength(2)
})

it('puts the first choice back in the list when a late answer rules it out', () => {
  useAutoPlayback.getState().update({ enabled: true, cachedMode: 'only' })
  const quiet = source('1080p WEB-DL'), view = list(sourcesOf([quiet]))
  expect(rowNames()).toHaveLength(1)
  // The addon turns out to say which ones are ready, so this one isn't known to be.
  view.show(sourcesOf([quiet, source('720p WEB-DL', { name: '[RD+]' })]))
  expect(rowNames()[0]).toMatch(/^720p WEB-DL/)
  expect(screen.getByRole('button', { name: /^Hidden by your rules/ })).toHaveTextContent('1')
})

it('moves between rows with the arrow keys, Home and End', async () => {
  list(sourcesOf([source('1080p WEB-DL'), source('720p WEB-DL'), source('480p WEB-DL')]))
  const rows = [...document.querySelectorAll<HTMLElement>('[data-source]')]
  rows[0].focus()
  await userEvent.keyboard('{ArrowDown}'); expect(rows[1]).toHaveFocus()
  await userEvent.keyboard('{End}'); expect(rows[2]).toHaveFocus()
  await userEvent.keyboard('{ArrowDown}'); expect(rows[2]).toHaveFocus()
  await userEvent.keyboard('{Home}'); expect(rows[0]).toHaveFocus()
})

it('ignores a late previous-title response and plays the new movie stream', async () => {
  let resolveOld!: (value: unknown) => void
  request.mockImplementation((path: string) => path.startsWith('/api/streams/movie/film-a') ? new Promise(resolve => { resolveOld = resolve }) : Promise.resolve(response([streams[1]])))
  const play = vi.fn(), qc = client()
  const page = (media: MediaPreview) => <QueryClientProvider client={qc}><Page media={media} onPlay={play} onBack={vi.fn()} /></QueryClientProvider>
  const view = render(page(movie))
  await waitFor(() => expect(resolveOld).toBeDefined())
  view.rerender(page({ ...movie, id: 'film-b', name: 'New film' }))
  await act(async () => resolveOld(response([streams[0]])))
  await userEvent.click(await screen.findByRole('button', { name: /^720p Synthetic B/ }))
  expect(screen.queryByRole('button', { name: /^1080p Synthetic A/ })).not.toBeInTheDocument()
  expect(play.mock.calls[0][0].url).toBe(streams[1].url)
  expect(play.mock.calls[0][1].mediaId).toBe('film-b')
})

it('binds streams to episodes and discards late responses', async () => {
  let resolveOld!: (value: unknown) => void
  request.mockImplementation((path: string) => path.startsWith('/api/streams/series/episode-a') ? new Promise(resolve => { resolveOld = resolve }) : Promise.resolve(response([streams[1]])))
  const play = vi.fn(), user = userEvent.setup()
  render(<QueryClientProvider client={client()}><Page media={series} onPlay={play} onBack={vi.fn()} /></QueryClientProvider>)
  await user.click(await screen.findByText('1. Pilot')); await waitFor(() => expect(resolveOld).toBeDefined())
  await user.click(screen.getByRole('button', { name: 'Back to episodes' })); await user.click(screen.getByText('2. Second'))
  await act(async () => resolveOld(response([streams[0]])))
  await user.click(await screen.findByRole('button', { name: /^720p Synthetic B/ }))
  expect(screen.queryByRole('button', { name: /^1080p Synthetic A/ })).not.toBeInTheDocument()
  expect(play.mock.calls[0][1]).toMatchObject({ videoId: 'episode-b', mediaId: 'show-a', episodeContext: { episode: 2 } })
})

it('keeps cached streams usable through a refetch and error, replacing only on success', async () => {
  let resolveRefresh!: (value: unknown) => void
  request.mockResolvedValue(response())
  const play = vi.fn(), qc = client()
  render(<QueryClientProvider client={qc}><Page media={movie} onPlay={play} onBack={vi.fn()} /></QueryClientProvider>)
  await screen.findByRole('button', { name: /^1080p Synthetic A/ })
  request.mockImplementation((path: string) => path.startsWith('/api/streams/') ? new Promise(resolve => { resolveRefresh = resolve }) : Promise.resolve(response()))
  let refresh!: Promise<void>
  act(() => { refresh = qc.invalidateQueries({ queryKey: ['streams', 'movie', movie.id] }) })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Look for sources again' })).toBeDisabled())
  await userEvent.click(screen.getByRole('button', { name: /^1080p Synthetic A/ }))
  expect(play).toHaveBeenCalledOnce()
  await act(async () => { resolveRefresh(response([streams[1]])); await refresh })
  await waitFor(() => expect(screen.queryByRole('button', { name: /^1080p Synthetic A/ })).not.toBeInTheDocument())
  expect(screen.getByRole('button', { name: /^720p Synthetic B/ })).toBeEnabled()
  request.mockImplementation((path: string) => path.startsWith('/api/streams/') ? Promise.reject(new Error('Provider unavailable')) : Promise.resolve(response()))
  await act(async () => { await qc.invalidateQueries({ queryKey: ['streams', 'movie', movie.id] }) })
  expect(await screen.findByRole('alert')).toHaveTextContent('Provider unavailable')
  expect(screen.getByRole('button', { name: /^720p Synthetic B/ })).toBeEnabled()
})

it('shows a named partial provider failure with its reason and retries only that provider', async () => {
  const addons = ['fast', 'torbox'].map(id => ({ id, manifest: { name: id === 'torbox' ? 'TorBox' : 'Fast addon', resources: ['stream'], types: ['movie'] } }))
  let failed = true
  request.mockImplementation((path: string) => {
    if (path === '/api/addons') return Promise.resolve({ items: addons })
    if (path.endsWith('addon_id=torbox') && failed) return Promise.resolve({ responses: [], errors: [{ addon_id: 'torbox', error: 'HTTP 401. Check your provider API key.' }] })
    return Promise.resolve(response([streams[path.endsWith('addon_id=torbox') ? 1 : 0]]))
  })
  const play = vi.fn()
  render(<QueryClientProvider client={client()}><Page media={movie} onPlay={play} onBack={vi.fn()} /></QueryClientProvider>)
  expect(await screen.findByRole('alert')).toHaveTextContent('TorBox: HTTP 401. Check your provider API key.')
  await userEvent.click(screen.getByRole('button', { name: /^1080p Synthetic A/ }))
  expect(play).toHaveBeenCalledOnce()
  const fastCalls = request.mock.calls.filter(([path]) => path.endsWith('addon_id=fast')).length
  failed = false
  await userEvent.click(screen.getByRole('button', { name: 'Retry TorBox' }))
  expect(await screen.findByRole('button', { name: /^720p Synthetic B/ })).toBeEnabled()
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  expect(request.mock.calls.filter(([path]) => path.endsWith('addon_id=fast'))).toHaveLength(fastCalls)
})


it('shows all failed addons with separate retries without blocking the detail page', async () => {
  const addons = ['TorBox', 'Other provider'].map(id => ({ id, manifest: { name: id, resources: ['stream'], types: ['movie'] } }))
  request.mockImplementation((path: string) => Promise.resolve(path === '/api/addons' ? { items: addons } : path.startsWith('/api/streams/') ? { responses: [], errors: [{ addon_id: 'failed', error: 'Provider took too long to respond.' }] } : response([])))
  render(<QueryClientProvider client={client()}><Page media={movie} onPlay={vi.fn()} onBack={vi.fn()} /></QueryClientProvider>)
  expect(await screen.findByRole('button', { name: 'Retry TorBox' })).toBeEnabled()
  expect(await screen.findByRole('button', { name: 'Retry Other provider' })).toBeEnabled()
  expect(screen.getAllByRole('alert')).toHaveLength(2)
  expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled()
})
