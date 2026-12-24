import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '@/components/ui/toast'
import { useAppStore } from '@/store/app-store'

import type { Channel, Programme } from './channels'
import { ChannelsArea } from './channels-area'
import { readRemembered } from './opened-channel'

const api = vi.fn(), open = vi.fn()
let navigate: (to: unknown) => void = () => {}
vi.mock('@tanstack/react-router', async original => ({ ...await original<object>(), useNavigate: () => (to: unknown) => navigate(to) }))
vi.mock('@/lib/back', () => ({ leave: (_: unknown, to: string) => navigate({ to }) }))
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => api(...args), ApiError: class ApiError extends Error {} }))
vi.mock('@/features/media/detail/external-players', async original => ({ ...await original<object>(), openExternalPlayback: (...args: unknown[]) => open(...args) }))
vi.mock('@/features/media/detail/player', () => ({ MediaPlayerPage: ({ stream }: { stream: { url: string } }) => <div data-testid="player" data-url={stream.url} /> }))

const now = Math.floor(Date.now() / 1000)
const show = (id: number, name: string, from: number, minutes: number, more: Partial<Programme> = {}): Programme =>
  ({ id, video: `${name}:${id}`, start: now + from * 60, end: now + (from + minutes) * 60, label: `S1 E${id}`, title: `Part ${id}`, media: { type: 'series', id: name.toLowerCase(), name }, ...more })
const channel = (number: number, name: string, items: Programme[], more: Partial<Channel> = {}): Channel =>
  ({ id: `c${number}`, kind: 'own', forYou: false, number, name, colour: 'blue', mode: 'going', order: 'shuffle', position: null, items, pending: null, ...more })
const live = () => channel(2, 'Drama', [show(1, 'Harbour', -10, 50), show(2, 'Glass Hill', 40, 50), show(3, 'Salt Road', 90, 50)])
const waiting = () => channel(3, 'Rainy Days', [show(6, 'Orchard', 0, 40), show(7, 'Orchard', 40, 40)], { mode: 'waits', position: 0 })
const source = (name: string) => ({ url: `https://media.example/${name}.mp4`, name: `${name} 1080p`, title: `${name} 1080p` })

let channels: Channel[], streams: unknown[], settings: Record<string, unknown>, preferences: () => Promise<unknown>, playing: () => Promise<unknown>, answer: () => Promise<unknown>
let client: QueryClient, go: (to: { path: string; channel?: string; start?: boolean }) => void
const sent = (part: string) => api.mock.calls.filter(([path, options]) => `${options?.method ?? 'GET'} ${path}`.includes(part))
function Address({ first }: { first: { path: string; channel?: string; start?: boolean } }) {
  const [at, setAt] = useState(first)
  useEffect(() => {
    go = setAt
    navigate = to => { const { params, search } = to as { params?: { _splat: string }; search?: { channel?: string; start?: boolean } }; setAt({ path: params?._splat ?? '', ...search }) }
  }, [])
  return <ChannelsArea {...at} onOpenMedia={() => {}} />
}
const guide = { path: '' }, address = (id: string, start?: boolean) => ({ path: 'watch', channel: id, start })
/** Loads Wadi at an address, the way a reload or a cold start does. */
const load = (first: Parameters<typeof Address>[0]['first']) => {
  cleanup()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<StrictMode><QueryClientProvider client={client}><ToastProvider><Address first={first} /></ToastProvider></QueryClientProvider></StrictMode>)
}
const button = (name: string | RegExp) => screen.findByRole('button', { name })
/** A press of its own: long enough after the last one not to be the second half of a double tap. */
let skipped = 0
const press = async (name: string | RegExp) => { const found = await button(name); skipped += 1000; await userEvent.click(found) }
const wait = (ms = 60) => act(() => new Promise(resolve => setTimeout(resolve, ms)))
const key = (name: string, more = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key: name, ...more })
/** Taps a channel in the guide. */
const tap = async (name: string, first = guide) => { load(first); await press(new RegExp(`^${name},.*on now`)); if (screen.queryByRole('region', { name: 'Selected programme' })) await press(/^(Join now|Watch|Resume)$/); skipped += 1000 }
const opened = (times = 1) => waitFor(() => expect(open).toHaveBeenCalledTimes(times))
const hide = (hidden: boolean) => { vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden); act(() => { document.dispatchEvent(new Event('visibilitychange')) }) }
const later = (minutes: number) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime((now + minutes * 60) * 1000) }

beforeEach(() => {
  channels = [live(), waiting(), channel(4, 'Late Films', [show(9, 'Night Ferry', -5, 90, { video: null, label: '1 h 30 min', title: undefined, media: { type: 'movie', id: 'ferry', name: 'Night Ferry' } })])]
  streams = [source('first'), source('second')]
  settings = { stream_action: 'external', external_player_preset: 'iina', external_player_template: '' }
  preferences = async () => settings
  playing = async () => channels[1] = { ...channels[1], items: channels[1].items.slice(1) }
  answer = async () => ({ streams, responses: [{ addon_id: 'a', response: { streams } }] })
  open.mockResolvedValue(undefined)
  const clock = performance.now.bind(performance); vi.spyOn(performance, 'now').mockImplementation(() => clock() + skipped)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  api.mockImplementation(async (path: string) => {
    if (path === '/api/channels' || path === '/api/channels/refresh') return { now, ready: true, pending: 0, channels }
    if (path.endsWith('/playing')) return playing()
    if (path === '/api/addons') return { items: [{ id: 'a', manifest: { id: 'a', name: 'Example', types: ['series', 'movie'], resources: ['stream'] } }] }
    if (path.startsWith('/api/stream')) return answer()
    if (path === '/api/settings/playback') return preferences()
    if (path.includes('playback')) return settings
    if (path.startsWith('/api/settings')) return {}
    return { items: [] }
  })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); api.mockReset(); open.mockReset(); sessionStorage.clear(); localStorage.clear(); onlineManager.setOnline(true) })

describe('opening the other player', () => {
  it('happens once for a channel chosen in the guide, where the channel is, and leaves a way back', async () => {
    await tap('Harbour'); await opened()
    const [url, preferences, startAt] = open.mock.calls[0]
    expect(url).toBe('https://media.example/first.mp4'); expect(preferences.external_player_preset).toBe('iina')
    expect(startAt).toBeGreaterThanOrEqual(600); expect(startAt).toBeLessThan(620)
    expect(await button('Back to IINA')).toBeInTheDocument()
    expect(screen.getByText(/^(9|10) min in$/)).toBeInTheDocument(); expect(screen.getByText(/^Until /)).toBeInTheDocument()
    await wait(300); expect(open).toHaveBeenCalledTimes(1); expect(screen.queryByTestId('player')).toBeNull()
  })
  it('says so while it looks, and more presses change nothing', async () => {
    let found = () => {}; const base = answer; answer = () => new Promise(resolve => { found = () => resolve(base()) })
    await tap('Harbour')
    const main = await button('Opening IINA'); expect(main).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(main); await userEvent.click(main); found(); await opened(); await wait(); expect(open).toHaveBeenCalledTimes(1)
  })
  it('never happens on a reload, a cold start or an address that was typed', async () => {
    await tap('Harbour'); await opened()
    load(address('c2')); expect(await button('Back to IINA')).toBeInTheDocument(); await wait(200)
    sessionStorage.clear(); load(address('c2')); expect(await button('Play in IINA')).toBeInTheDocument(); await wait(200)
    load(address('c2', true)); expect(await button('Play in IINA')).toBeInTheDocument(); await wait(200)
    expect(open).toHaveBeenCalledTimes(1)
  })
  it('never happens because the viewer came back, turned the phone or left and went forward again', async () => {
    await tap('Harbour'); await opened(); await button('Back to IINA')
    hide(true); hide(false); fireEvent.focus(window); fireEvent(window, new Event('pageshow')); fireEvent(window, new Event('resize')); fireEvent(window, new Event('orientationchange'))
    await act(() => client.invalidateQueries()); await wait(200)
    act(() => go(guide)); await button(/^Harbour,/); act(() => go(address('c2'))); await button('Back to IINA'); await wait(200)
    expect(open).toHaveBeenCalledTimes(1)
  })
  it('is called off when the viewer looks away while a source is being found', async () => {
    let found = () => {}; const base = answer; answer = () => new Promise(resolve => { found = () => resolve(base()) })
    await tap('Harbour'); await button('Opening IINA'); await waitFor(() => expect(sent('/api/stream')).toHaveLength(1))
    hide(true); found(); await wait(); hide(false); await wait(200)
    expect(open).not.toHaveBeenCalled(); await press('Play in IINA'); await opened()
  })
  it('is called off when the viewer leaves, or chooses another channel first', async () => {
    let found: (() => void)[] = []; const base = answer; answer = () => new Promise(resolve => { found.push(() => resolve(base())) })
    await tap('Harbour'); await waitFor(() => expect(found).toHaveLength(1))
    await press(/^4 ?Night Ferry/); await waitFor(() => expect(found).toHaveLength(2)); found.forEach(done => done()); await opened(); await wait(200)
    expect(open).toHaveBeenCalledTimes(1); expect(await screen.findByRole('heading', { name: 'Night Ferry' })).toBeInTheDocument()
    found = []; await press(/^2 ?Harbour/); await press('Back to the guide'); found.forEach(done => done()); await wait(200)
    expect(open).toHaveBeenCalledTimes(1)
  })
  it('counts a double tap as one press, on every button', async () => {
    const twice = async (name: string | RegExp) => { const found = await button(name); skipped += 1000; fireEvent.click(found); await wait(150); fireEvent.click(found.isConnected ? found : await button(name)); await wait(150) }
    await tap('Harbour'); await opened(); await button('Back to IINA')
    await twice('Back to IINA'); expect(open).toHaveBeenCalledTimes(2)
    await twice('Start over'); expect(open).toHaveBeenCalledTimes(3)
    await twice('Play next'); expect(open).toHaveBeenCalledTimes(4); expect(screen.getByRole('heading', { name: 'Glass Hill' })).toBeInTheDocument()
    await twice(/^4 ?Night Ferry/); expect(open).toHaveBeenCalledTimes(5)
    await twice(/^3 ?Orchard/); expect(open).toHaveBeenCalledTimes(6); await twice('Play next')
    expect(open).toHaveBeenCalledTimes(7); expect(sent('/playing')).toHaveLength(1); expect(sent('/watch-state')).toHaveLength(1)
  })
  it('ignores the second tap in the guide where it lands on another channel', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    load(guide); fireEvent.click(await button(/Harbour/)); fireEvent.click(await button(/^4 ?Night Ferry/)); await opened(); await wait(200)
    expect(open).toHaveBeenCalledTimes(1); expect(screen.getByRole('heading', { name: 'Harbour' })).toBeInTheDocument()
  })
  it('happens once when the clock redraws the screen at that very moment', async () => {
    const every = vi.spyOn(globalThis, 'setInterval'), ticks: (() => void)[] = []
    every.mockImplementation(((run: () => void) => { ticks.push(run); return 0 }) as never)
    let minutes = 0
    open.mockImplementation(async () => { if (minutes < 3) { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime((now + ++minutes * 60) * 1000); ticks.forEach(run => run()) } })
    await tap('Harbour'); await opened(); await wait(200)
    expect(ticks.length).toBeGreaterThan(0); expect(open).toHaveBeenCalledTimes(1)
  })
  it('is called off when the viewer looks away before Wadi knows where channels play', async () => {
    let known = () => {}; preferences = () => new Promise(resolve => { known = () => resolve(settings) })
    await tap('Harbour'); await screen.findByText('Opening the guide…'); hide(true); hide(false); await act(async () => known())
    expect(await button('Play in IINA')).toBeInTheDocument(); await wait(200); expect(open).not.toHaveBeenCalled()
  })
  it('never interrupts what plays in Wadi when that is only learned later', async () => {
    preferences = async () => { throw new Error('down') }
    await tap('Harbour'); expect(await screen.findByTestId('player')).toBeInTheDocument()
    preferences = async () => settings; await act(() => client.invalidateQueries()); await wait(200)
    expect(screen.getByTestId('player')).toBeInTheDocument(); expect(open).not.toHaveBeenCalled()
  })
  it('does not wait for a connection to come back', async () => {
    await tap('Harbour'); await opened(); act(() => onlineManager.setOnline(false))
    await press(/^4 ?Night Ferry/); expect(await screen.findByRole('alert')).toHaveTextContent('You’re offline.'); expect(await button('Try again')).toBeInTheDocument()
    act(() => onlineManager.setOnline(true)); await wait(200); expect(open).toHaveBeenCalledTimes(1); expect(screen.queryByRole('alert')).toBeNull()
    await press('Play in IINA'); await opened(2)
  })
  it('goes back to the same source without looking again', async () => {
    await tap('Harbour'); await opened(); const asked = sent('/api/stream').length
    load(address('c2')); await press('Back to IINA'); await opened(2)
    expect(open.mock.calls[1][0]).toBe('https://media.example/first.mp4'); expect(sent('/api/stream')).toHaveLength(asked)
  })
  it('looks again once the link is a day old', async () => {
    await tap('Harbour'); await opened()
    const saved = Object.keys(sessionStorage)[0], record = JSON.parse(sessionStorage.getItem(saved)!); sessionStorage.setItem(saved, JSON.stringify({ ...record, at: record.at - 25 * 3600 }))
    load(address('c2')); expect(await button('Play in IINA')).toBeInTheDocument()
  })
  it('starts over from the beginning with the same source, and skips ahead without marking anything watched', async () => {
    await tap('Harbour'); await opened(); await button('Back to IINA'); const asked = sent('/api/stream').length
    await press('Start over'); await opened(2); expect(open.mock.calls[1]).toEqual(['https://media.example/first.mp4', expect.anything(), 0]); expect(sent('/api/stream')).toHaveLength(asked)
    await press('Play next'); await opened(3); expect(await screen.findByRole('heading', { name: 'Glass Hill' })).toBeInTheDocument(); expect(open.mock.calls[2][2]).toBe(0)
    expect([sent('/playing'), sent('/watch-state')]).toEqual([[], []])
  })
  it('uses a source the viewer picks', async () => {
    await tap('Harbour'); await opened(); await button('Back to IINA')
    await press('Sources'); await userEvent.click(await within(await screen.findByRole('dialog', { name: /Sources/ })).findByRole('button', { name: /^second 1080p, from/ }))
    await opened(2); expect(open.mock.calls[1][0]).toBe('https://media.example/second.mp4')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('keys', () => {
  it('move through the channels without opening any until Enter', async () => {
    await tap('Harbour'); await opened(); await button('Back to IINA'); const asked = sent('/api/stream').length
    key('ArrowDown'); key('PageDown'); await wait(1300)
    expect(open).toHaveBeenCalledTimes(1); expect(sent('/api/stream')).toHaveLength(asked); expect(screen.getByRole('button', { name: /^4 ?Night Ferry/ })).toHaveFocus()
    key('Enter'); await opened(2); expect(await screen.findByRole('heading', { name: 'Night Ferry' })).toBeInTheDocument()
  })
  it('Enter on another button presses that button, not the highlighted channel', async () => {
    await tap('Harbour'); await opened(); await button('Back to IINA'); key('ArrowDown')
    act(() => screen.getByRole('button', { name: 'Start over' }).focus()); skipped += 1000; await userEvent.keyboard('{Enter}'); await opened(2)
    expect(open.mock.calls[1][2]).toBe(0); expect(screen.getByRole('heading', { name: 'Harbour' })).toBeInTheDocument()
  })
  it('Escape first puts the highlight back, then leaves', async () => {
    await tap('Harbour'); await opened(); await button('Back to IINA')
    key('ArrowDown'); key('Escape'); expect(screen.getByRole('navigation', { name: 'Channels' })).toBeInTheDocument()
    key('Escape'); expect(await button(/^Harbour,/)).toBeInTheDocument(); expect(open).toHaveBeenCalledTimes(1)
  })
})

describe('when the programme ended while the viewer was away', () => {
  it('shows what is on now on a live channel, and plays that on a press', async () => {
    await tap('Harbour'); await opened(); await button('Back to IINA')
    later(45); hide(true); hide(false)
    expect(await screen.findByRole('heading', { name: 'Glass Hill' }, { timeout: 3000 })).toBeInTheDocument(); await wait(200); expect(open).toHaveBeenCalledTimes(1)
    await press('Play in IINA'); await opened(2); expect(open.mock.calls[1][2]).toBeGreaterThanOrEqual(300); expect(open.mock.calls[1][2]).toBeLessThan(330)
    expect([sent('/playing'), sent('/watch-state')]).toEqual([[], []])
  })
  it('asks on a channel that waits, and only a yes marks it watched and goes on', async () => {
    await tap('Orchard'); await opened(); expect(await screen.findByText(/^Opened at /)).toBeInTheDocument()
    later(41); load(address('c3'))
    expect(await screen.findByText('Did you finish it?')).toBeInTheDocument(); await wait(200)
    expect(open).toHaveBeenCalledTimes(1); expect([sent('/playing'), sent('/watch-state')]).toEqual([[], []])
    expect(screen.getByRole('button', { name: 'Back to IINA' })).toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Start over' })).toBeInTheDocument()
    await press('Yes, play S1 E7'); await opened(2)
    expect(sent('/playing')[0][1].body).toMatchObject({ item: 6, ended: true })
    await waitFor(() => expect(sent('/watch-state')[0]?.[1].body).toMatchObject({ video_id: 'Orchard:6', watched: true }))
    expect(open.mock.calls[1][2]).toBe(0); expect(screen.getByText('S1 E7, Part 7')).toBeInTheDocument()
  })
  it('does not ask before there was time to finish it', async () => {
    await tap('Orchard'); await opened(); later(39); load(address('c3'))
    expect(await button('Back to IINA')).toBeInTheDocument(); expect(screen.queryByText('Did you finish it?')).toBeNull()
  })
  it('going back or starting over is not a yes', async () => {
    await tap('Orchard'); await opened(); later(41); load(address('c3'))
    await press('Back to IINA'); await opened(2); expect(open.mock.calls[1][2]).toBeUndefined()
    await press('Start over'); await opened(3); expect(open.mock.calls[2][2]).toBe(0)
    expect([sent('/playing'), sent('/watch-state')]).toEqual([[], []])
  })
  it('goes past a programme that never opened without calling it watched', async () => {
    streams = []; await tap('Orchard'); await screen.findByRole('alert'); streams = [source('late')]; const looked = sent('refresh').length
    await press('Play next'); await waitFor(() => expect(sent('/playing')).toHaveLength(1)); expect(await screen.findByText('S1 E7, Part 7')).toBeInTheDocument(); await wait()
    expect(sent('/watch-state')).toHaveLength(0)
    // Asking for more before the server has moved on could bring the old programme back.
    const order = api.mock.calls.map(([path]) => path as string).filter(path => /refresh$|playing$/.test(path)); expect(order.slice(looked)).toEqual(['/api/channels/c3/playing', '/api/channels/refresh'])
  })
  it('does not open the next one if the viewer looked away while it was being saved', async () => {
    let saved = () => {}; const base = playing; playing = () => new Promise(resolve => { saved = () => resolve(base()) })
    await tap('Orchard'); await opened(); later(41); load(address('c3')); await press('Yes, play S1 E7'); await waitFor(() => expect(sent('/playing')).toHaveLength(1))
    hide(true); hide(false); await act(async () => saved()); await wait(200)
    expect(open).toHaveBeenCalledTimes(1); await waitFor(() => expect(sent('/watch-state')).toHaveLength(1)); await press('Play in IINA'); await opened(2)
  })
  it('stays put and marks nothing when that could not be saved', async () => {
    playing = async () => { throw new Error('offline') }
    await tap('Orchard'); await opened(); later(41); load(address('c3')); await press('Yes, play S1 E7')
    expect(await screen.findByRole('alert')).toHaveTextContent('Wadi couldn’t save that.'); expect(open).toHaveBeenCalledTimes(1); expect(sent('/watch-state')).toHaveLength(0)
  })
})

describe('after the phone closed Wadi', () => {
  const phone = () => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)')
  const kept = () => JSON.parse(localStorage.getItem('wadi.last-channel') ?? 'null')
  /** The tab's own storage is gone, and Wadi starts on the channel. */
  const closed = (id: string) => { sessionStorage.clear(); load(address(id)) }
  beforeEach(() => { phone(); useAppStore.setState({ token: 'session', activeProfileId: 'alice' }) })
  afterEach(() => useAppStore.setState({ token: null, activeProfileId: null }))

  it('only the channel, the programme and the time stay on the device', async () => {
    await tap('Harbour'); await opened(); await button('Back to IINA')
    expect(kept()).toEqual({ profile: 'alice', channel: 'c2', item: 1, live: true, at: expect.any(Number), until: now + 40 * 60, keep: now + 70 * 60 })
  })
  it('nothing is kept on a computer, where Wadi stays open', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh)')
    await tap('Harbour'); await opened(); await button('Back to IINA'); expect(kept()).toBeNull()
  })
  it('is kept for half an hour past the end, and never more than six hours', async () => {
    await tap('Orchard'); await opened(); await button('Back to IINA')
    later(69); expect(readRemembered()?.channel).toBe('c3'); later(71); expect(readRemembered()).toBeNull()
    vi.useRealTimers(); channels[1].items[0].end += 20 * 3600; await tap('Orchard'); await opened(2); await button('Back to IINA')
    later(359); expect(readRemembered()?.channel).toBe('c3'); later(361); expect(readRemembered()).toBeNull()
  })
  it('belongs to one profile, and needs somebody signed in', async () => {
    await tap('Harbour'); await opened(); await button('Back to IINA'); expect(readRemembered()?.channel).toBe('c2')
    useAppStore.setState({ activeProfileId: 'bob' }); expect(readRemembered()).toBeNull()
    useAppStore.setState({ token: null, activeProfileId: 'alice' }); expect(readRemembered()).toBeNull()
  })
  it('shows the programme, and looks for a source and opens the player only on a press', async () => {
    await tap('Harbour'); await opened(); await button('Back to IINA'); const asked = sent('/api/stream').length
    closed('c2'); const main = await button('Open in IINA'); expect(screen.getByRole('heading', { name: 'Harbour' })).toBeInTheDocument()
    hide(true); hide(false); await act(() => client.invalidateQueries()); await wait(200)
    expect(open).toHaveBeenCalledTimes(1); expect(sent('/api/stream')).toHaveLength(asked)
    skipped += 1000; await userEvent.click(main); await opened(2); expect(await button('Back to IINA')).toBeInTheDocument()
  })
  it('asks for one more press when the phone refused to open the player', async () => {
    await tap('Harbour'); await opened(); await button('Back to IINA'); closed('c2'); await press('Open in IINA'); await opened(2); const asked = sent('/api/stream').length
    expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent('IINA doesn’t seem to have opened.')
    await press('Try again'); await opened(3); expect(sent('/api/stream')).toHaveLength(asked)
  }, 9000)
  it('asks a waiting channel’s question when it is due, and only a yes counts', async () => {
    await tap('Orchard'); await opened(); await button('Back to IINA')
    later(39); closed('c3'); await button('Open in IINA'); expect(screen.queryByText('Did you finish it?')).toBeNull()
    later(41); closed('c3'); expect(await screen.findByText('Did you finish it?')).toBeInTheDocument(); expect(await button('Open in IINA')).toBeInTheDocument()
    await wait(200); expect(open).toHaveBeenCalledTimes(1); expect([sent('/playing'), sent('/watch-state')]).toEqual([[], []])
    await press('Yes, play S1 E7'); await opened(2); await waitFor(() => expect(sent('/watch-state')[0]?.[1].body).toMatchObject({ video_id: 'Orchard:6', watched: true }))
    expect(kept()).toMatchObject({ channel: 'c3', item: 7 })
  })
  it('shows what is on now once the live programme is over', async () => {
    await tap('Harbour'); await opened(); await button('Back to IINA'); later(45); closed('c2')
    expect(await screen.findByRole('heading', { name: 'Glass Hill' })).toBeInTheDocument(); expect(await button('Play in IINA')).toBeInTheDocument()
  })
  it('gets the link again where links are copied', async () => {
    settings = { ...settings, stream_action: 'copy' }; await tap('Orchard'); await button('Copy link')
    closed('c3'); await button('Get the link'); later(41); closed('c3'); await screen.findByText('Did you finish it?'); await press('Get the link'); expect(await button('Copy link')).toBeInTheDocument()
  })
  it('is forgotten for another channel, or when it plays in Wadi after all', async () => {
    await tap('Harbour'); await opened(); await button('Back to IINA'); expect(kept()).not.toBeNull()
    streams = []; await press(/^4 ?Night Ferry/); await screen.findByRole('alert'); expect(kept()).toBeNull()
    streams = [source('first')]; await press('Try again'); await opened(2); await screen.findByRole('alert', {}, { timeout: 4000 }); expect(kept()).toMatchObject({ channel: 'c4' })
    await press('Play in Wadi'); await screen.findByTestId('player'); expect(kept()).toBeNull()
  }, 9000)
})

describe('where to start', () => {
  it('gives a waiting channel its saved place, or says where to skip to', async () => {
    channels[1].position = 600; await tap('Orchard'); await opened(); expect(open.mock.calls[0][2]).toBe(600)
    expect(await screen.findByText(/^Skip to/)).toHaveTextContent('Skip to 10:00 in IINA.')
  })
  it('says nothing when the player is told', async () => {
    settings = { ...settings, external_player_preset: 'infuse' }; await tap('Harbour'); await opened(); await button('Back to Infuse'); expect(screen.queryByText(/^Skip to/)).toBeNull()
  })
  it('leaves a waiting channel at its beginning to the player', async () => { await tap('Orchard'); await opened(); expect(open.mock.calls[0][2]).toBeUndefined() })
})

describe('when it does not work', () => {
  const phone = () => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)')
  it('offers what is next or another source when nothing is found, and tries again on a press', async () => {
    streams = []; await tap('Harbour')
    expect(await screen.findByRole('alert')).toHaveTextContent('None of your addons has a source for S1 E1.'); expect(await button('Choose a source')).toBeInTheDocument(); expect(await button('Play next')).toBeInTheDocument()
    streams = [source('late')]; await act(() => client.invalidateQueries()); await wait(200); expect(open).not.toHaveBeenCalled()
    await press('Try again'); await opened(); expect(open.mock.calls[0][0]).toBe('https://media.example/late.mp4')
  })
  it('tells an addon that failed from one that has nothing, and from being offline', async () => {
    answer = async () => { throw new Error('down') }; await tap('Harbour'); expect(await screen.findByRole('alert')).toHaveTextContent('None of your addons answered.')
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false); await press('Try again'); await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('You’re offline.'))
  })
  it('says what the player link or the desktop app said, and can play it in Wadi', async () => {
    open.mockRejectedValue(new Error('Could not open that player.')); await tap('Harbour')
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not open that player.'); expect(sessionStorage).toHaveLength(0)
    await press('Play in Wadi'); expect(await screen.findByTestId('player')).toHaveAttribute('data-url', 'https://media.example/first.mp4')
  })
  it('notices on a phone that nothing covered Wadi', async () => {
    phone(); await tap('Harbour'); await opened()
    expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent('IINA doesn’t seem to have opened.'); expect(await button('Play in Wadi')).toBeInTheDocument()
  })
  it('does not think so when the other app did, or on a computer, where both stay in view', async () => {
    phone(); await tap('Harbour'); await opened(); await button('Back to IINA'); hide(true); hide(false); await wait(2700); expect(screen.queryByRole('alert')).toBeNull()
    vi.restoreAllMocks(); open.mockResolvedValue(undefined); await tap('Harbour'); await opened(2); await wait(2700); expect(screen.queryByRole('alert')).toBeNull()
  }, 9000)
  it('explains an empty channel and one that was deleted', async () => {
    channels = [...channels, channel(5, 'Bare', [])]; load(address('c5')); expect(await screen.findByRole('heading', { name: 'Nothing on this channel yet' })).toBeInTheDocument()
    load(address('gone')); expect(await screen.findByRole('heading', { name: 'This channel isn’t there any more' })).toBeInTheDocument()
    await press(/^2 ?Harbour/); await opened(); expect(await button('Back to IINA')).toBeInTheDocument()
  })
})

describe('other choices in Settings', () => {
  it('says "your player" for a link of your own', async () => {
    settings = { ...settings, external_player_preset: 'custom', external_player_template: 'mine://{url}' }; await tap('Harbour'); await opened(); expect(await button('Back to your player')).toBeInTheDocument()
  })
  it('downloads a playlist', async () => { settings = { ...settings, external_player_preset: 'm3u' }; await tap('Harbour'); await opened(); expect(await button('Download playlist')).toBeInTheDocument() })
  it('copies the link on a press of its own', async () => {
    const writeText = vi.fn(async () => {}); vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } }, userAgent: { value: '' }, platform: { value: '' } }))
    settings = { ...settings, stream_action: 'copy' }; await tap('Harbour'); const copy = await button('Copy link')
    expect(writeText).not.toHaveBeenCalled(); fireEvent.click(copy); await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://media.example/first.mp4'))
    expect(await button('Link copied')).toBeInTheDocument(); expect(open).not.toHaveBeenCalled(); expect(screen.queryByRole('button', { name: 'Start over' })).toBeNull()
  })
  it('leaves playing in Wadi as it was', async () => { settings = {}; await tap('Harbour'); expect(await screen.findByTestId('player')).toBeInTheDocument(); expect(open).not.toHaveBeenCalled() })
})
