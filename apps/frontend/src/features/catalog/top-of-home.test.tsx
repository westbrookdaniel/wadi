import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/api/queries'
import type { BrowseLayout } from '@/api/types'
import { topSources } from '../../../shared/top-of-home.js'
import { buildBrowseRowCandidates, createDefaultBrowseLayout, resolveVisibleBrowseRows } from './browse-layout'
import { HomePage } from './home-page'
import { withoutTopRows, writeTop } from './top-of-home'

const api = vi.fn()
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => api(...args), ApiError: class ApiError extends Error {} }))
vi.mock('@tanstack/react-router', async original => ({ ...await original<object>(), Link: ({ children }: { children: React.ReactNode }) => <a href="#all">{children}</a> }))

type Answer = string[] | Promise<string[]> | 'fail'
let client: QueryClient, catalogs: Record<string, Answer>, lists: Record<string, string[]>, picks: Answer
const key = (id: string) => `catalog:a:movie:${id}`
const film = (name: string) => ({ id: name.toLowerCase(), type: 'movie', name, poster: `/${name}.jpg` })
const layoutOf = (keys: string[], more = {}): BrowseLayout => writeTop(createDefaultBrowseLayout(), { sources: keys.map(key => ({ key, on: true })), rotate: true, ...more })
const answer = async (value: Answer) => { const names = await value; if (names === 'fail') throw new Error('Down'); return names as string[] }
function home(layout: BrowseLayout) {
  api.mockImplementation(async (path: string) => {
    if (path === '/api/catalogs') return { items: Object.keys(catalogs).map(id => ({ addon_id: 'a', addon_name: 'Example', catalog: { type: 'movie', id, name: `Row ${id}` } })) }
    if (path === '/api/settings/browse-layout') return layout
    if (path === '/api/lists') return { items: Object.keys(lists).map(id => ({ id, name: `List ${id}` })) }
    if (path.startsWith('/api/lists/')) return { items: lists[path.split('/')[3]].map(name => ({ id: name, media_type: 'movie', media_id: name.toLowerCase(), title: name, poster: `/${name}.jpg`, meta: null })) }
    if (path.startsWith('/api/picks?')) return { day: '2030-01-01', stale: false, items: (await answer(picks)).map(name => ({ wildcard: false, reason: { kind: 'similar', text: `Because of ${name}` }, facts: { ...film(name), genres: [], cast: [], directors: [] } })) }
    if (path.startsWith('/api/catalog/')) return { responses: [{ addon_id: 'a', response: { metas: (await answer(catalogs[/movie\/([^?]+)/.exec(path)![1]])).map(film) } }] }
    return { items: [] }
  })
  return render(<QueryClientProvider client={client}><HomePage onOpenMedia={() => {}} onOpenAddons={() => {}} /></QueryClientProvider>)
}
const shown = () => screen.getByRole('region', { name: 'Suggestions' }).querySelector('h2')?.textContent
const dots = () => screen.queryAllByRole('button', { name: /^Show / }).map(dot => dot.getAttribute('aria-label')!.slice(5))
const asked = () => [...new Set(api.mock.calls.map(([path]) => String(path)).filter(path => path.startsWith('/api/catalog/')).map(path => /movie\/([^?]+)/.exec(path)![1]))]
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  catalogs = { one: ['A1', 'A2', 'A3', 'A4'], two: ['B1', 'B2', 'B3', 'B4'] }; lists = {}; picks = ['P1', 'P2', 'P3', 'P4']
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); api.mockReset() })

describe('the saved choice', () => {
  it('reads what the release before this one saved, exactly', () => {
    const on = (hero?: object) => topSources(hero).filter(source => source.on).map(source => source.key)
    expect(on()).toEqual(['auto'])
    expect(on({ hidden: false, source: 'first', rotate: true })).toEqual(['first'])
    expect(on({ hidden: false, source: 'watchlist:1', rotate: true })).toEqual(['watchlist:1'])
    expect(on({ hidden: true, source: 'auto', rotate: true })).toEqual([])
    expect(topSources({ hidden: true, source: 'first' })).toEqual([{ key: 'first', on: false }, { key: 'auto', on: false }])
  })
  it('is one that release understands, and gives way to a change made there', () => {
    const hero = writeTop(createDefaultBrowseLayout(), { sources: [{ key: 'auto', on: false }, { key: 'x', on: true }, { key: 'y', on: true }] }).hero!
    expect(hero).toMatchObject({ hidden: false, source: 'x', rotate: true })
    expect(topSources(hero)).toEqual(hero.sources)
    const off = (key: string) => ({ key, on: false })
    expect(topSources({ ...hero, hidden: true })).toEqual([off('auto'), off('x'), off('y')])
    expect(topSources({ ...hero, source: 'y' })).toEqual([{ key: 'y', on: true }, off('auto'), off('x')])
    const none = writeTop({ ...createDefaultBrowseLayout(), hero }, { sources: hero.sources!.map(source => ({ ...source, on: false })) }).hero!
    expect(none).toMatchObject({ hidden: true, source: 'x' })
    expect(topSources({ ...none, hidden: false }).find(source => source.on)?.key).toBe('x')
  })
})

describe('the banner', () => {
  it('takes from each source in turn, without doubles, and says where a title comes from', async () => {
    catalogs.two = ['A1', 'B1', 'B2', 'B3']
    home(layoutOf(['auto', key('one'), key('two')]))
    await waitFor(() => expect(dots()).toEqual(['P1', 'A1', 'P2', 'A2', 'B1', 'P3']))
    expect(screen.getByText('Because of P1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Not for me' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show B1' }))
    expect(screen.getByRole('region', { name: 'Suggestions' })).toHaveTextContent('Row two')
    expect(screen.queryByRole('button', { name: 'Not for me' })).toBeNull()
  })
  it('shows whoever answers first in its own place, and stays there when the others follow', async () => {
    const slow = Promise.withResolvers<string[]>(); picks = slow.promise
    home(layoutOf(['auto', key('one')]))
    await waitFor(() => expect(shown()).toBe('A1'))
    expect(dots()).toEqual(['A1', 'A2', 'A3'])
    await act(async () => { slow.resolve(['P1', 'P2', 'P3']) })
    await waitFor(() => expect(dots()).toEqual(['P1', 'A1', 'P2', 'A2', 'P3', 'A3']))
    expect(shown()).toBe('A1')
  })
  it('starts from the last visit, and keeps those titles while newer ones arrive', async () => {
    const layout = layoutOf([key('one')])
    client.setQueryData(queryKeys.browseLayout, layout)
    client.setQueryData(queryKeys.catalogs, [{ addon_id: 'a', addon_name: 'Example', catalog: { type: 'movie', id: 'one', name: 'Row one' } }])
    for (const empty of [queryKeys.lists, queryKeys.continueWatching(12)]) client.setQueryData(empty, [])
    client.setQueryData(queryKeys.catalog('movie', 'one', { addon_id: 'a' }), [{ ...film('Known'), raw: {} }])
    await client.invalidateQueries({ refetchType: 'none' })
    home(layout)
    expect(shown()).toBe('Known')
    await screen.findByRole('button', { name: 'Open A1' })
    expect(shown()).toBe('Known')
  })
  it('skips what fails, is empty or gone, and asks for no more than six sources', async () => {
    catalogs = Object.fromEntries(['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'].map(id => [id, [`${id}1`, `${id}2`]]))
    catalogs.two = 'fail'
    const layout = layoutOf([key('one'), 'catalog:gone:movie:x', ...Object.keys(catalogs).slice(1).map(key)])
    // Nothing but the banner asks.
    layout.pages.home.hidden = Object.keys(catalogs).map(key)
    home(layout)
    await waitFor(() => expect(dots()).toEqual(['one1', 'three1', 'four1', 'five1', 'six1', 'seven1']))
    expect(asked()).not.toContain('eight'); expect(asked()).toContain('seven')
    expect(screen.queryByText('Couldn’t load suggestions')).toBeNull()
  })
  it('shows what failed as soon as it answers, unless something else is there by then', async () => {
    catalogs.one = 'fail'; const again = () => act(() => client.refetchQueries({ queryKey: ['catalog'] }))
    home(layoutOf([key('one')]))
    expect(await screen.findByText('Couldn’t load suggestions')).toBeInTheDocument()
    catalogs.one = ['A1', 'A2']; await userEvent.click(within(screen.getByRole('region', { name: 'No suggestions available' })).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(shown()).toBe('A1'))
    cleanup(); client.clear(); catalogs.one = 'fail'
    home(layoutOf([key('one'), key('two')]))
    await waitFor(() => expect(dots()).toEqual(['B1', 'B2', 'B3', 'B4']))
    catalogs.one = ['A1', 'A2']; await again()
    await screen.findByRole('button', { name: 'Open A1' })
    expect(dots()).toEqual(['B1', 'B2', 'B3', 'B4'])
    cleanup(); client.clear(); catalogs.two = 'fail'
    home(layoutOf([key('two')]))
    await waitFor(() => expect(shown()).toBe('A1'))
    catalogs.two = ['B1']; await again()
    await screen.findByRole('button', { name: 'Open B1' })
    expect(dots()).toEqual(['A1', 'A2'])
  })
  it('falls back to the first catalog when nothing chosen has a title, but not for an empty list', async () => {
    picks = []; home(layoutOf(['auto', 'catalog:gone:movie:x']))
    await waitFor(() => expect(shown()).toBe('A1'))
    expect(screen.getByRole('region', { name: 'Suggestions' })).toHaveTextContent('Row one')
    cleanup(); client.clear(); lists = { mine: [] }
    home(layoutOf(['watchlist:mine']))
    await screen.findByRole('button', { name: 'Open A1' })
    expect(screen.queryByRole('region', { name: 'Suggestions' })).toBeNull()
  })
  it('leaves its catalogs and lists out of the rows when asked to, for as long as they are on', async () => {
    lists = { mine: ['L1'] }
    const rows = () => screen.queryAllByRole('heading', { level: 2 }).map(item => item.textContent).filter(name => /^(Row|List)/.test(name ?? ''))
    home(layoutOf([key('one'), 'watchlist:mine'], { keepRows: false }))
    await waitFor(() => expect(rows()).toEqual(['Row two']))
    cleanup(); client.clear()
    home(writeTop(layoutOf([key('one')], { keepRows: false }), { sources: [{ key: key('one'), on: false }] }))
    await waitFor(() => expect(rows()).toEqual(['Row one', 'Row two', 'List mine']))
    expect(screen.queryByRole('region', { name: 'Suggestions' })).toBeNull()
  })
  it('keeps the series of a row whose films are at the top', () => {
    const candidates = buildBrowseRowCandidates(['movie', 'series'].map(type => ({ addon_id: 'a', addon_name: 'Example', catalog: { type, id: 'one', name: 'Popular' } })), [])
    const types = (mode: 'combined' | 'movie' | 'series') => withoutTopRows(resolveVisibleBrowseRows(candidates, { order: [], hidden: ['continue_watching'], catalogModes: { [key('one')]: mode } }), layoutOf([key('one')], { keepRows: false }), candidates)
      .map(row => row.catalogEntries?.map(entry => entry.catalog.type))
    expect(types('combined')).toEqual([['series']])
    expect(types('series')).toEqual([['series']])
    expect(types('movie')).toEqual([])
  })
  it('moves on every eight seconds, past titles still on their way', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    vi.useFakeTimers({ shouldAdvanceTime: true })
    catalogs.two = new Promise(() => {})
    home(layoutOf([key('one'), key('two')]))
    await waitFor(() => expect(shown()).toBe('A1'))
    await act(() => vi.advanceTimersByTimeAsync(8100)); expect(shown()).toBe('A2')
    await act(() => vi.advanceTimersByTimeAsync(16000)); expect(shown()).toBe('A1')
  })
})
