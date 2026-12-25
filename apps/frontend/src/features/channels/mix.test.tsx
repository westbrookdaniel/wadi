import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '@/components/ui/toast'

import { newMix, newMixSource, type ChannelInput, type ChannelTitle, type Found, type MixAsk, type Rule, type Words } from './channels'
import { ChannelEditor, type EditorView, type Like } from './editor'
import { matchRules, mixFromName } from './mix-rules'

const api = vi.fn()
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => api(...args), ApiError: class ApiError extends Error {} }))

const words: Words = {
  genres: ['animation', 'anime', 'comedy', 'romance', 'horror', 'sci-fi', 'documentary', 'action', 'drama'], countries: ['Japan', 'South Korea'], people: ['Ana Example', 'Bo Sample'],
  titles: [{ type: 'series', id: 'salt', name: 'Salt Road', releaseInfo: '2012' }, { type: 'movie', id: 'comet', name: 'Paper Comet' }],
}
const titles = (count: number, from = 0): ChannelTitle[] => Array.from({ length: count }, (_, index) => ({ type: 'series', id: `t${from + index}`, name: `Title ${from + index}`, releaseInfo: '2010' }))
let answer: (ask: MixAsk) => Partial<Found> | Promise<Partial<Found>>
let saved: ChannelInput | undefined
let stored: object | undefined
const asks = () => api.mock.calls.filter(([path]) => path === '/api/channels/mix').map(([, options]) => options.body as MixAsk)

function Editor({ id, like }: { id?: string; like?: Like }) {
  const [view, setView] = useState<EditorView>({})
  return <ChannelEditor id={id} like={like} {...view} onView={setView} onDone={() => {}} />
}
const mount = (id?: string, like?: Like) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><Editor id={id} like={like} /></ToastProvider></QueryClientProvider>)
const named = async (name: string) => { mount(); await userEvent.type(await screen.findByRole('textbox', { name: 'Channel name' }), name) }
const makeMix = async () => { mount(); await userEvent.click(await screen.findByRole('button', { name: /^Make a mix/ })) }
const include = () => screen.getByRole('combobox', { name: 'Include' })
const shown = () => within(screen.getByRole('region', { name: 'Titles' })).queryAllByRole('listitem').map(item => item.textContent?.replace('2010', ''))
const heading = (name: string) => screen.findByRole('heading', { name })

beforeEach(() => {
  saved = stored = undefined; answer = ({ keep }) => ({ titles: [...keep, ...titles(24 - keep.length)], total: 60 })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  api.mockImplementation(async (path: string, options?: { method?: string; body?: never }) => {
    if (path === '/api/channels/words') return words
    if (path === '/api/channels/mix') return { pending: 0, failed: false, total: 0, titles: [], ...await answer(options!.body!) }
    if (path === '/api/channels/preview') return { now: 0, pending: 0, slots: [], titles: [], items: [] }
    if (path === '/api/channels/c1' && !options?.method) return stored
    if (path.startsWith('/api/channels') && options?.method) { saved = options.body; return { id: 'c1', number: 1, items: [] } }
    if (path === '/api/channels') return { now: 0, ready: true, pending: 0, channels: [] }
    return { items: [] }
  })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); api.mockReset() })

describe('what a word means', () => {
  const first = (text: string) => matchRules(text, words)[0]
  it('knows genres, anime, countries, people, years and titles', () => {
    expect(first('anime')).toEqual({ kind: 'anime' })
    expect(first('hor')).toEqual({ kind: 'genre', value: 'horror' })
    expect(first('Documentaries')).toEqual({ kind: 'genre', value: 'documentary' })
    expect(first('romcom')).toEqual({ kind: 'genre', value: 'romance&comedy' })
    expect(first('korean')).toEqual({ kind: 'country', value: 'South Korea' })
    expect(first('ana ex')).toEqual({ kind: 'person', value: 'Ana Example' })
    expect(first('90s')).toEqual({ kind: 'years', from: 1990, to: 1999 })
    expect(first('1994')).toEqual({ kind: 'years', from: 1994, to: 1994 })
    expect(first('like salt')).toEqual({ kind: 'like', type: 'series', id: 'salt', name: 'Salt Road' })
    expect(matchRules('zzz', words)).toEqual([]); expect(matchRules('western', words)).toEqual([])
    expect(matchRules('salt', words, { titles: false })).toEqual([])
  })
  it('reads a channel’s name only when it understands all of it', () => {
    const rules = (name: string) => mixFromName(name, words)
    expect(rules('Anime')).toMatchObject({ include: [{ kind: 'anime' }], type: 'both' })
    expect(rules('90s action films')).toMatchObject({ include: [{ kind: 'years', from: 1990, to: 1999 }, { kind: 'genre', value: 'action' }], type: 'movie' })
    expect(rules('Short episodes')).toMatchObject({ include: [], type: 'series', length: 'short' })
    expect(rules('Comedy and horror')?.include).toHaveLength(2)
    expect(rules('K-drama')?.include).toEqual([{ kind: 'country', value: 'South Korea' }, { kind: 'genre', value: 'drama' }])
    expect(rules('Anime films and shows')).toMatchObject({ type: 'both', length: 'any' }); expect(rules('Short films')).toMatchObject({ type: 'movie', length: 'short' })
    for (const name of ['', 'Films and shows', 'English comedy', 'Sunday nights', 'Comedy for Bo', 'My channel', '5']) expect(rules(name), name).toBeNull()
  })
})

describe('a suggestion', () => {
  it('fills the channel with one press, and it can be saved', async () => {
    await named('Anime')
    expect(await screen.findByText(/Title 0, Title 1, Title 2 and 21 more/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Use this mix' }))
    expect(screen.getByRole('button', { name: 'Anime mix24 titles, new ones each week' })).toHaveFocus()
    expect(screen.getByRole('textbox', { name: 'Channel name' })).toHaveValue('Anime')
    await userEvent.click(screen.getByRole('button', { name: 'Save channel' }))
    await waitFor(() => expect(saved?.sources).toMatchObject([{ list: expect.stringMatching(/^mix:/), name: 'Anime mix', mix: { include: [{ kind: 'anime' }], fresh: true }, titles: titles(24) }]))
  })
  it('is not made for a name it does not understand, or cannot fill', async () => {
    await named('Sunday nights'); await act(() => new Promise(resolve => setTimeout(resolve, 600)))
    expect(asks()).toHaveLength(0); expect(screen.queryByText(/^Fill it with/)).toBeNull()
    cleanup(); answer = () => ({ titles: titles(3), total: 3 })
    await named('Horror'); await waitFor(() => expect(asks()).toHaveLength(1))
    await waitFor(() => expect(screen.queryByText(/^Fill it with/)).toBeNull())
    expect(screen.getByRole('button', { name: /^Make a mix/ })).toBeInTheDocument()
  })
})

describe('making a mix', () => {
  it('turns words into rules and shows what they find, and says when a word means nothing', async () => {
    await makeMix(); await heading('24 titles')
    await userEvent.type(include(), 'com'); expect(screen.getByRole('option', { name: /^Comedy/ })).toHaveAttribute('aria-selected', 'true')
    expect(asks()).toHaveLength(1)
    await userEvent.keyboard('{Enter}')
    await userEvent.type(include(), '90s{Enter}')
    await userEvent.type(screen.getByRole('combobox', { name: 'Leave out' }), 'japan{Enter}')
    await heading('24 titles')
    expect(asks().at(-1)?.mix).toMatchObject({ include: [{ kind: 'genre', value: 'comedy' }, { kind: 'years', from: 1990, to: 1999 }], exclude: [{ kind: 'country', value: 'Japan' }] })
    await userEvent.type(include(), 'zebra{Enter}')
    expect(screen.getByText('Nothing called “zebra” in your addons.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove zebra' })).toBeNull()
    await userEvent.clear(include()); await userEvent.type(include(), '{Backspace}')
    await waitFor(() => expect(asks().at(-1)?.mix.include).toEqual([{ kind: 'genre', value: 'comedy' }]))
    // It joins the channel when asked to.
    await userEvent.click(screen.getByRole('button', { name: 'Add this mix' }))
    expect(await screen.findByRole('button', { name: /^Comedy mix/ })).toHaveFocus()
  })
  it('pins, removes and brings back, and keeps both through Show me others', async () => {
    await makeMix(); await heading('24 titles')
    await userEvent.click(screen.getByRole('button', { name: 'Pin Title 3' }))
    answer = ({ keep }) => ({ titles: [...keep, ...titles(1, 90)], total: 60 })
    await userEvent.click(screen.getByRole('button', { name: 'Remove Title 5' }))
    await waitFor(() => expect(shown()).toContain('Title 90')); expect(shown()).not.toContain('Title 5')
    expect(asks().at(-1)).toMatchObject({ mix: { removed: ['series:t5'], pinned: [{ id: 't3' }] } }); expect(asks().at(-1)?.keep).toHaveLength(23)
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(shown()[5]).toBe('Title 5')
    answer = ({ keep }) => ({ titles: [...keep, ...titles(23, 100)], total: 60 })
    await userEvent.click(screen.getByRole('button', { name: 'Show me others' }))
    await waitFor(() => expect(shown()).toEqual(['Title 3', ...titles(23, 100).map(title => title.name)]))
    expect(asks().at(-1)?.keep.map(title => title.id)).toEqual(['t3']); expect(asks().at(-1)?.mix.past).toHaveLength(23); expect(asks().at(-1)?.mix.removed).toEqual([])
  })
  it('does not bring titles back that were found by other rules', async () => {
    await makeMix(); await heading('24 titles')
    answer = ({ keep }) => ({ titles: [...keep, ...titles(1, 90)], total: 60 })
    await userEvent.click(screen.getByRole('button', { name: 'Remove Title 5' }))
    // Focus moves on a frame later. Typing before that would lose it halfway.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove Title 6' })).toHaveFocus())
    let late: (found: Partial<Found>) => void = () => {}
    answer = () => new Promise(resolve => { late = resolve })
    await userEvent.type(include(), 'horror{Enter}'); await heading('Finding titles…')
    await userEvent.click(screen.getByRole('button', { name: 'Undo' })); await heading('Finding titles…')
    await act(async () => late({ titles: titles(24, 300), total: 30 }))
    await waitFor(() => expect(shown()).toEqual(titles(24, 300).map(title => title.name)))
    answer = () => ({ titles: titles(24, 300), total: 30 }); await userEvent.type(include(), 'comedy{Enter}')
    await waitFor(() => expect(asks().at(-1)?.mix.removed).toEqual([]))
  })
  it('goes on finding titles after its page was left, and does not take a few for all of them', async () => {
    let pending = 1
    answer = () => ({ titles: titles(pending ? 5 : 24), total: 60, pending }); await makeMix(); await heading('5 titles')
    await userEvent.click(screen.getByRole('button', { name: 'Add this mix' }))
    expect(await screen.findByRole('button', { name: 'My mixFinding titles…' })).toBeInTheDocument()
    pending = 0; expect(await screen.findByRole('button', { name: 'My mix24 titles, new ones each week' })).toBeInTheDocument()
  })
  it('says an addon did not answer even when pinned titles are there', async () => {
    await makeMix(); await heading('24 titles'); await userEvent.click(screen.getByRole('button', { name: 'Pin Title 3' }))
    answer = () => ({ failed: true, titles: titles(1, 3), total: 1 }); await userEvent.type(include(), 'comedy{Enter}'); await heading('No titles yet')
  })
  it('is offered up to four times', async () => {
    stored = { id: 'c1', name: 'Mine', number: 4, colour: 'blue', sources: Array.from({ length: 4 }, (_, index) => newMixSource({}, titles(5, index * 10))), order: 'shuffle', mode: 'going', timeZone: 'UTC', slots: [], items: [] }
    mount('c1'); await userEvent.click(await screen.findByRole('button', { name: 'Add' }))
    expect(screen.getByRole('button', { name: 'Titles' })).toBeInTheDocument(); expect(screen.queryByRole('button', { name: 'Mix' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Lists' })); expect(screen.getByRole('button', { name: 'Lists' })).toHaveFocus()
  })
  it('says when few fit, none do, or no addon answers', async () => {
    answer = () => ({ titles: titles(5), total: 5 }); await makeMix()
    await heading('Only 5 titles fit'); expect(screen.getByRole('button', { name: 'Show me others' })).toBeDisabled()
    answer = () => ({}); await userEvent.type(include(), 'horror{Enter}')
    await heading('Nothing fits'); expect(screen.getByText('Try removing a rule.')).toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Add this mix' })).toBeDisabled()
    answer = () => ({ failed: true }); await userEvent.type(include(), 'comedy{Enter}')
    await heading('No titles yet'); expect(screen.getByText('Your addons did not answer.')).toBeInTheDocument()
    answer = () => ({ titles: titles(24), total: 30 }); await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await heading('24 titles')
  })
  it('leaves an answer to earlier rules behind', async () => {
    await makeMix(); await heading('24 titles')
    let late: (found: Partial<Found>) => void = () => {}
    answer = ({ mix }) => mix.include.length === 1 ? new Promise(resolve => { late = resolve }) : { titles: titles(24, 200), total: 30 }
    await userEvent.type(include(), 'comedy{Enter}'); await heading('Finding titles…')
    await userEvent.type(include(), 'horror{Enter}'); await waitFor(() => expect(shown()[0]).toBe('Title 200'))
    await act(async () => late({ titles: titles(24, 300), total: 30 }))
    expect(shown()[0]).toBe('Title 200')
  })
  it('changes one that is in the channel beside a list and a title, and only that', async () => {
    const mix = newMixSource({ include: [{ kind: 'anime' }] as Rule[] }, titles(24)), rest = [{ list: 'l1', name: 'Rainy days' }, { type: 'series', id: 'salt', name: 'Salt Road' }]
    stored = { id: 'c1', name: 'Mine', number: 4, colour: 'blue', sources: [mix, ...rest], order: 'shuffle', mode: 'going', timeZone: 'UTC', slots: [], items: [] }
    mount('c1'); await userEvent.click(await screen.findByRole('button', { name: /^Anime mix/ }))
    await heading('24 titles'); expect(asks()).toHaveLength(0)
    await userEvent.click(screen.getByRole('radio', { name: 'Films' }))
    await waitFor(() => expect(asks()).toHaveLength(1)); await heading('24 titles')
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Save channel' }))
    await waitFor(() => expect(saved?.sources).toMatchObject([{ list: mix.list, name: 'Anime films mix', mix: { ...newMix(), include: [{ kind: 'anime' }], type: 'movie' } }, ...rest]))
  })
})

describe('on a phone', () => {
  it('keeps the finer rules behind one line that says how many are set', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    await makeMix(); await heading('24 titles')
    await userEvent.click(screen.getByText(/^Leave out, length/)); await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Rating' }), '7')
    await waitFor(() => expect(screen.getByText('1 set')).toBeInTheDocument()); expect(asks().at(-1)?.mix.rating).toBe(7)
  })
})

it('starts a channel from a title, ready to save', async () => {
  answer = () => ({ total: 12, titles: titles(12) })
  const name = 'A Title Much Longer Than Any Channel Name Can Be'
  mount(undefined, { type: 'series', id: 'tram', name })
  expect(await screen.findByRole('textbox', { name: 'Channel name' })).toHaveValue(`Like ${name}`.slice(0, 40).trim())
  await userEvent.click(screen.getByRole('button', { name: 'Save channel' }))
  await waitFor(() => expect(saved?.sources).toMatchObject([{ mix: { include: [{ kind: 'like', type: 'series', id: 'tram', name }] }, titles: titles(12) }]))
})
