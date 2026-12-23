import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { setKnownTitle } from '@/api/known-titles'
import { localDay, queryKeys, updateWatchProgress } from '@/api/queries'
import type { BrowseLayout, CatalogEntry, Pick, Picks } from '@/api/types'
import { BrowseLayoutSettings } from '@/features/app-shell/browse-layout-settings'
import { createDefaultBrowseLayout, normalizeBrowseLayout } from '@/features/catalog/browse-layout'
import { HomePage } from '@/features/catalog/home-page'
import { SearchPage } from '@/features/catalog/search-page'
import { useDeviceStore } from '@/store/device-store'

import { readMadeForYou, useMadeForYou, writeMadeForYou } from './preferences'

const api = vi.fn()
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => api(...args), ApiError: class ApiError extends Error {} }))

vi.mock('@tanstack/react-router', async original => ({ ...await original<object>(), Link: ({ children }: { children: React.ReactNode }) => <a href="#all">{children}</a> }))

const entry = (extra?: { name: string }[]): CatalogEntry => ({ addon_id: 'a', addon_name: 'Example', catalog: { type: 'movie', id: 'top', name: 'Popular', extra } })
const pick = (name: string, reason: string | null = null, more = {}): Pick => ({
  wildcard: false, reason: reason ? { kind: 'similar', text: reason } : null,
  facts: { id: name.toLowerCase().replaceAll(' ', '-'), type: 'movie', name, releaseInfo: '2022', runtime: 104, genres: ['drama'], cast: [], directors: [], poster: 'https://img.example/p.svg', ...more },
})
const names = ['Orchard Fire', 'Low Water', 'Paper Boats', 'Second Summer', 'Quiet Harbour', 'Glass Hill', 'Reserve Title', 'Another Reserve']

type Setup = { layout?: Partial<BrowseLayout>; picks?: Pick[]; stale?: boolean; refreshed?: Pick[]; search?: boolean; fail?: string[] }
function serve({ layout = {}, picks = names.map((name, index) => pick(name, index ? null : 'Because you finished Salt Road')), stale = false, refreshed = picks, search = true, fail = [] }: Setup = {}) {
  api.mockImplementation(async (path: string, options?: { method?: string; body?: unknown }) => {
    if (fail.some(item => `${options?.method ?? 'GET'} ${path}`.startsWith(item))) throw new Error('failed')
    if (path === '/api/catalogs') return { items: [entry(search ? [{ name: 'search' }] : undefined)] }
    if (path === '/api/settings/browse-layout') return options?.method === 'PUT' ? options.body : { ...createDefaultBrowseLayout(), ...layout }
    if (path.startsWith('/api/picks?')) return { day: localDay(), stale, items: picks }
    if (path === '/api/picks/refresh') return { day: localDay(), stale: false, items: refreshed }
    if (path.startsWith('/api/picks/dismissals/')) return null
    if (path.startsWith('/api/catalog/')) return { responses: [{ addon_id: 'a', response: { metas: [{ id: 'first', name: 'First Row Title', poster: 'https://img.example/f.svg' }] } }] }
    return { items: [] }
  })
}
const calls = (part: string) => api.mock.calls.filter(([path, options]) => `${options?.method ?? 'GET'} ${path}`.includes(part)).length
let client: QueryClient
const show = (page: React.ReactNode) => render(<QueryClientProvider client={client}>{page}</QueryClientProvider>)
const home = () => show(<HomePage onOpenMedia={() => {}} onOpenSettings={() => {}} />)
const heading = (name: string) => screen.findByRole('heading', { level: 2, name })

beforeEach(() => { vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} })); client = new QueryClient({ defaultOptions: { queries: { retry: false } } }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); api.mockReset(); useDeviceStore.setState({ tvMode: false }) })

describe('top of Home', () => {
  it('shows the first pick with its reason, year and length, and six dots', async () => {
    serve(); home()
    expect(await heading('Orchard Fire')).toBeInTheDocument()
    expect(screen.getByText('Because you finished Salt Road')).toBeInTheDocument()
    expect(screen.getByText('2022, 1 h 44 min')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Show / })).toHaveLength(6)
    await userEvent.click(screen.getByRole('button', { name: 'Show Low Water' }))
    expect(await heading('Low Water')).toBeInTheDocument()
    expect(screen.queryByText(/^Because/)).not.toBeInTheDocument()
  })

  it('removes a pick, brings up the next, and puts it back with Undo', async () => {
    serve(); home()
    await heading('Orchard Fire')
    await userEvent.click(screen.getByRole('button', { name: 'Not for me' }))
    expect(await heading('Low Water')).toBeInTheDocument()
    expect(screen.getByText('Orchard Fire won’t be suggested again')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show Reserve Title' })).toBeInTheDocument()
    expect(calls('PUT /api/picks/dismissals/movie/orchard-fire')).toBe(1)
    const undo = screen.getByRole('button', { name: 'Undo' })
    expect(undo).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(await heading('Orchard Fire')).toBeInTheDocument()
    await waitFor(() => expect(calls('DELETE /api/picks/dismissals/movie/orchard-fire')).toBe(1))
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  })

  it('puts a pick back and says so when the dismissal could not be saved', async () => {
    serve({ fail: ['PUT /api/picks/dismissals'] }); home()
    await heading('Orchard Fire')
    await userEvent.click(screen.getByRole('button', { name: 'Not for me' }))
    expect(await screen.findByText('That was not saved. Try again.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show Orchard Fire' })).toBeInTheDocument()
  })

  it('falls back to the first catalog when picks fail or are empty', async () => {
    serve({ fail: ['GET /api/picks'] }); home()
    expect(await heading('First Row Title')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Not for me' })).not.toBeInTheDocument()
    cleanup(); client.clear()
    serve({ picks: [] }); home()
    expect(await heading('First Row Title')).toBeInTheDocument()
  })

  it('refreshes old picks later, and never swaps them while the page is open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    serve({ stale: true, refreshed: [pick('Fresh Title')] }); home()
    await heading('Orchard Fire')
    expect(calls('/api/picks/refresh')).toBe(0)
    await act(() => vi.advanceTimersByTimeAsync(6000))
    expect(calls('/api/picks/refresh')).toBe(1)
    expect(screen.getByRole('heading', { level: 2, name: 'Orchard Fire' })).toBeInTheDocument()
    cleanup(); home()
    expect(await heading('Fresh Title')).toBeInTheDocument()
  })

  it('shows the last picks at once and never swaps them for fresh ones', async () => {
    client.setQueryData(queryKeys.browseLayout, createDefaultBrowseLayout())
    client.setQueryData(queryKeys.catalogs, [entry()])
    for (const key of [queryKeys.lists, queryKeys.continueWatching(12)]) client.setQueryData(key, [])
    client.setQueryData(queryKeys.picks, { day: '2029-12-31', stale: false, items: [pick('Known Title', 'Because you finished Salt Road')] })
    await client.invalidateQueries({ refetchType: 'none' })
    serve(); home()
    expect(screen.getByRole('heading', { level: 2, name: 'Known Title' })).toBeInTheDocument()
    await waitFor(() => expect(client.getQueryData<Picks>(queryKeys.picks)?.items).toHaveLength(8))
    expect(screen.getByRole('heading', { level: 2, name: 'Known Title' })).toBeInTheDocument()
    expect(calls('GET /api/picks')).toBe(1)
    cleanup(); home()
    expect(screen.getByRole('heading', { level: 2, name: 'Orchard Fire' })).toBeInTheDocument()
  })

  it('leaves out a title started since the picks were made', async () => {
    serve(); home()
    await heading('Orchard Fire'); cleanup()
    await updateWatchProgress({ media_type: 'movie', media_id: 'orchard-fire', video_id: null, position_seconds: 60, duration_seconds: 6000 })
    home()
    expect(screen.getByRole('heading', { level: 2, name: 'Low Water' })).toBeInTheDocument()
    await waitFor(() => expect(calls('GET /api/picks')).toBe(2))
    setKnownTitle({ type: 'movie', id: 'orchard-fire' }, false)
  })

  it.each([
    ['first catalog', { hero: { hidden: false, source: 'first', rotate: true } }, true],
    ['a chosen catalog', { hero: { hidden: false, source: 'catalog:a:movie:top', rotate: true } }, true],
    ['off', { hero: { hidden: true, source: 'auto', rotate: true } }, false],
  ])('asks for no picks when set to %s', async (_, layout, hero) => {
    serve({ layout }); home()
    await screen.findByRole('button', { name: 'Open First Row Title' })
    expect(screen.queryAllByRole('region', { name: 'Suggestions' })).toHaveLength(hero ? 1 : 0)
    expect(calls('/api/picks')).toBe(0)
  })

  it('leaves TV Home as it was', async () => {
    useDeviceStore.setState({ tvMode: true }); serve(); home()
    await screen.findByRole('button', { name: 'Open First Row Title' })
    expect(calls('/api/picks')).toBe(0)
  })
})

describe('Suggested in Search', () => {
  const search = () => show(<SearchPage onOpenMedia={() => {}} />)
  it('shows before typing, goes away for a search, and comes back', async () => {
    serve(); search()
    expect(await screen.findByRole('button', { name: 'Open Orchard Fire' })).toBeInTheDocument()
    const input = screen.getByRole('searchbox')
    fireEvent.change(input, { target: { value: 'first' } })
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Suggested' })).not.toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(await screen.findByRole('button', { name: 'Open Orchard Fire' })).toBeInTheDocument()
    expect(calls('GET /api/picks')).toBe(1)
  })

  it('asks for nothing on return to a search, and shows when it is cleared', async () => {
    serve(); const { unmount } = search()
    fireEvent.change(await screen.findByRole('searchbox'), { target: { value: 'first' } })
    await screen.findByRole('button', { name: 'Open First Row Title' })
    unmount(); client.clear(); api.mockClear(); search()
    await screen.findByRole('button', { name: 'Open First Row Title' })
    expect(screen.getByRole('searchbox')).toHaveValue('first')
    expect(calls('/api/picks')).toBe(0)
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(await screen.findByRole('button', { name: 'Open Orchard Fire' })).toBeInTheDocument()
  })

  it('waits for the first picks behind a matching skeleton', async () => {
    serve({ picks: [], stale: true, refreshed: [pick('Fresh Title')] }); search()
    expect(await screen.findByRole('status', { name: 'Loading suggestions' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Open Fresh Title' })).toBeInTheDocument()
  })

  it.each([
    ['there are no picks', { picks: [] }],
    ['picks fail', { fail: ['GET /api/picks'] }],
    ['the first picks fail', { picks: [], stale: true, fail: ['POST /api/picks/refresh'] }],
    ['it is turned off', { layout: { madeForYou: { search: false, channels: true } } }],
  ])('shows nothing when %s', async (_, setup) => {
    serve(setup as Setup); search()
    await waitFor(() => expect(calls('browse-layout')).toBe(1))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Suggested' })).not.toBeInTheDocument())
    if (_ === 'it is turned off') expect(calls('/api/picks')).toBe(0)
  })

  it('keeps the existing message when nothing can be searched', async () => {
    serve({ search: false }); search()
    expect(await screen.findByText('No searchable catalogs')).toBeInTheDocument()
    expect(calls('/api/picks')).toBe(0)
  })
})

describe('Made for you settings', () => {
  it('reads defaults and keeps the top of Home a single choice', () => {
    const layout = createDefaultBrowseLayout()
    expect(readMadeForYou(layout)).toEqual({ topOfHome: 'auto', search: true, channels: true })
    const off = writeMadeForYou(layout, { topOfHome: 'off' })
    expect(readMadeForYou(off).topOfHome).toBe('off')
    expect(readMadeForYou(writeMadeForYou(off, { topOfHome: 'watchlist:1' })).topOfHome).toBe('watchlist:1')
    const quiet = writeMadeForYou({ ...layout, hero: { hidden: false, source: 'watchlist:1', rotate: false } }, { search: false })
    expect(quiet.hero).toEqual({ hidden: false, source: 'watchlist:1', rotate: false })
    expect(normalizeBrowseLayout(quiet).madeForYou).toEqual({ search: false, channels: true })
  })

  it('has one switch each, and the Home switch and Hero content always agree', async () => {
    serve(); show(<BrowseLayoutSettings />)
    const top = await screen.findByRole('checkbox', { name: /Top of Home/ })
    await waitFor(() => expect(top).toBeEnabled())
    expect(top).toBeChecked()
    const content = screen.getByRole('combobox', { name: 'Hero content' })
    expect(content).toHaveTextContent('For you')
    await userEvent.click(top)
    expect(content).toHaveTextContent('First available catalog')
    await userEvent.click(screen.getByRole('checkbox', { name: /Suggestions in Search/ }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Ready-made channels/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Save layout' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('/api/settings/browse-layout', expect.objectContaining({ method: 'PUT', body: expect.objectContaining({ hero: { hidden: false, source: 'first', rotate: true }, madeForYou: { search: false, channels: false } }) })))
  })

  it('changes one choice without touching the rest of the layout', async () => {
    serve({ layout: { hero: { hidden: false, source: 'watchlist:1', rotate: false } } })
    function Probe() { const { choices, update } = useMadeForYou(); return <button onClick={() => update({ channels: false })}>{JSON.stringify(choices)}</button> }
    show(<Probe />)
    await userEvent.click(await screen.findByText(/watchlist:1/))
    await waitFor(() => expect(screen.getByRole('button')).toHaveTextContent('"channels":false'))
    expect(api).toHaveBeenCalledWith('/api/settings/browse-layout', expect.objectContaining({ method: 'PUT', body: expect.objectContaining({ hero: { hidden: false, source: 'watchlist:1', rotate: false }, madeForYou: { search: true, channels: false } }) }))
  })
})
