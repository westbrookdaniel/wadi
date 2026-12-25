import { onlineManager, QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useContext, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '@/components/ui/toast'
import { createDefaultBrowseLayout } from '@/features/catalog/browse-layout'
import { ChannelPlaybackContext, type ChannelPlayer } from '@/features/media/detail/player/channel-playback'
import { noteInput } from '@/features/media/detail/player/still-watching'
import type { PlayableStream, PlaybackTarget } from '@/features/media/detail/types'
import { useAutoPlayback } from '@/store/auto-playback'
import { useDeviceStore } from '@/store/device-store'
import { toggleAppFullscreen } from '@/lib/keyboard'
import { fakeFullscreen } from '@/test/fullscreen'

import { channelKeys, mixQuery, previewQuery, type Channel, type Programme } from './channels'
import { ChannelsArea } from './channels-area'
import { ChannelEditor, type EditorView } from './editor'
import { GuidePage } from './guide'
import { WatchPage } from './watch'

const openMedia = vi.fn()
const api = vi.fn(), navigate = vi.fn()
vi.mock('@tanstack/react-router', async original => ({ ...await original<object>(), useNavigate: () => navigate }))
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => api(...args), ApiError: class ApiError extends Error {} }))

// Stands in for the player: it shows what it was asked to do and lets a test drive playback.
let drive: (next: Partial<ChannelPlayer['state']> & { failed?: boolean }) => void = () => {}
let endProgramme = () => {}
const seek = vi.fn(), openSources = vi.fn()
vi.mock('@/features/media/detail/player', async () => {
  const { useState } = await import('react')
  return { MediaPlayerPage: ({ target, stream }: { target: PlaybackTarget; stream: PlayableStream }) => {
    const channel = useContext(ChannelPlaybackContext)
    const [{ failed = false, ...state }, setState] = useState<Partial<ChannelPlayer['state']> & { failed?: boolean }>({ status: 'loading', currentTime: 0, duration: 0 })
    drive = next => setState(current => ({ ...current, ...next })); endProgramme = () => channel?.onEnded()
    return <div data-testid="player" className="player-viewport" data-channel={String(target.channel)} data-video={target.videoId ?? target.mediaId} data-start={Math.round(channel?.startAt ?? -1)} data-url={stream.url}>{channel?.render({ state: state as ChannelPlayer['state'], seek, controlsVisible: true, failed, failures: failed ? [{ stream, reason: 'HTTP 404' }] : [], stream, openSources })}</div>
  } }
})

const now = Math.floor(Date.now() / 1000)
let nextId = 1
const show = (name: string, from: number, minutes: number, more: Partial<Programme> = {}): Programme => {
  const id = nextId++
  return { id, video: `${name}:1:${id}`, start: now + from * 60, end: now + (from + minutes) * 60, label: `S1 E${id}`, title: `Part ${id}`, media: { type: 'series', id: name.toLowerCase(), name }, ...more }
}
const channel = (number: number, name: string, items: Programme[], more: Partial<Channel> = {}): Channel => ({ id: `c${number}`, kind: 'own', forYou: false, number, name, colour: 'blue', mode: 'going', order: 'shuffle', position: null, items, pending: null, ...more })
const film = (name: string): Programme['media'] => ({ type: 'movie', id: name, name, description: 'A quiet film.' })
const line = () => [
  channel(1, 'For You', [show('Lantern', -20, 60, { reason: 'Because you finished Salt Road' }), show('Low Water', 40, 30)], { id: 'foryou', kind: 'ready', forYou: true, mode: 'waits', position: 0 }),
  channel(2, 'Drama', [show('Harbour', -10, 50), show('Glass Hill', 40, 50)], { kind: 'ready' }),
  channel(3, 'Rainy Days', [show('Orchard', -30, 45), show('Signal', 15, 45), show('Tides', 60, 45)]),
  channel(4, 'Late Films', [show('Night Ferry', -5, 90, { video: null, label: '1 h 30 min', title: undefined, media: film('Night Ferry') })]),
]
let channels: Channel[]
let streams: unknown[]
let layout = createDefaultBrowseLayout()
const sent = (part: string) => api.mock.calls.filter(([path, options]) => `${options?.method ?? 'GET'} ${path}`.includes(part))
function serve() {
  api.mockImplementation(async (path: string, options?: { method?: string; body?: Record<string, unknown> }) => {
    const guide = () => ({ now, ready: layout.madeForYou?.channels !== false, pending: 0, channels })
    if (path === '/api/channels' && options?.method !== 'POST' || path === '/api/channels/refresh') return guide()
    if (path === '/api/channels/preview') return { now, pending: 0, slots: [], titles: [{ key: 'series:orchard', seasons: [1, 2], missing: false }], items: [show('Orchard', 0, 45), show('Signal', 45, 45)] }
    if (path.endsWith('/playing')) return channels.find(item => path.includes(`/${item.id}/`))
    if (path.endsWith('/keep')) return { ...channels[1], kind: 'own' }
    if (path.endsWith('/something-else')) return { ...channels[0], items: [show('Second Pick', 0, 50)] }
    if (path === '/api/channels') return channel(9, String(options?.body?.name), [show('Orchard', 0, 45)])
    if (path === '/api/settings/browse-layout') { if (options?.method === 'PUT') layout = options.body as never; return layout }
    if (path === '/api/addons') return { items: [{ id: 'a', manifest: { id: 'a', name: 'Example', types: ['series', 'movie'], resources: ['stream'] } }] }
    if (path.startsWith('/api/stream')) return { streams, responses: [{ addon_id: 'a', response: { streams } }] }
    if (path.startsWith('/api/settings') || path.includes('playback')) return {}
    return { items: [] }
  })
}
let phone = false
let client: QueryClient
const mount = (page: React.ReactNode) => render(<QueryClientProvider client={client}><ToastProvider>{page}</ToastProvider></QueryClientProvider>)
/** The editor with its pages over it, as the address keeps them. */
function Editor({ id, start = {} }: { id?: string; start?: EditorView }) {
  const [view, setView] = useState(start)
  return <ChannelEditor id={id} {...view} onView={setView} onDone={() => {}} />
}
const handlers = () => ({ onWatch: vi.fn(), onEdit: vi.fn(), onOpenMedia: vi.fn() })

beforeEach(() => {
  phone = false; nextId = 1; channels = line(); layout = createDefaultBrowseLayout()
  streams = [{ url: 'https://media.example/clip.mp4', name: 'Example 1080p', title: 'Clip 1080p' }]
  vi.stubGlobal('matchMedia', () => ({ matches: phone, addEventListener() {}, removeEventListener() {} }))
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); serve()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); api.mockReset(); seek.mockReset(); openSources.mockReset(); openMedia.mockReset(); useDeviceStore.setState({ spoilers: 'off' }) })

describe('a guide that fails', () => {
  const down = new Set<string>()
  const fail = (...paths: string[]) => paths.forEach(path => down.add(path))
  beforeEach(() => { const answers = api.getMockImplementation()!; api.mockImplementation(async (path: string, options?: object) => { if (down.has(path)) throw new Error('Down'); return answers(path, options) }) })
  afterEach(() => { down.clear(); onlineManager.setOnline(true) })
  const lantern = () => screen.findByRole('heading', { name: 'Lantern' })
  const alert = async () => (await screen.findByRole('alert')).textContent
  const again = async () => { down.clear(); await userEvent.click(screen.getByRole('button', { name: 'Try again' })) }

  it('stays on screen when it could not be loaded again', async () => {
    mount(<GuidePage {...handlers()} />); await lantern()
    fail('/api/channels'); await act(() => client.invalidateQueries({ queryKey: channelKeys.guide }))
    expect(client.getQueryState(channelKeys.guide)?.status).toBe('error')
    expect(await lantern()).toBeInTheDocument(); expect(screen.queryByRole('alert')).toBeNull()
  })
  it.each([[false], [true]])('stays, with a way to try again, when only bringing it up to date failed (phone: %s)', async isPhone => {
    phone = isPhone; fail('/api/channels/refresh'); mount(<GuidePage {...handlers()} />)
    expect(await alert()).toBe('Couldn’t update channelsTry again')
    expect(screen.getAllByText('Lantern').length).toBeGreaterThan(0)
    await again(); await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(screen.getAllByText('Lantern').length).toBeGreaterThan(0)
  })
  it('does not blame the addons for a guide that is out of date', async () => {
    channels = [channel(1, 'Drama', [show('Harbour', -300, 50)])]; fail('/api/channels/refresh'); mount(<GuidePage {...handlers()} />)
    expect(await alert()).toBe('Couldn’t update channelsTry again')
    expect(screen.getByRole('heading', { name: 'Nothing on yet' })).toBeInTheDocument()
    expect(screen.queryByText(/None of your addons/)).toBeNull()
  })
  it.each([[false], [true]])('says nothing about channels it knows nothing new about (phone: %s)', async isPhone => {
    phone = isPhone; channels = [channel(1, 'Drama', []), channel(2, 'Films', [], { pending: 3 })]; fail('/api/channels/refresh'); mount(<GuidePage {...handlers()} />)
    expect(await alert()).toBe('Couldn’t update channelsTry again'); expect(screen.getAllByText('Films').length).toBeGreaterThan(0)
    expect(screen.queryByText(/Nothing to play yet|Finding episodes/)).toBeNull()
  })
  it('says so above the timetable, not below every channel', async () => {
    fail('/api/channels/refresh'); mount(<GuidePage {...handlers()} />)
    expect((await screen.findByRole('alert')).compareDocumentPosition(screen.getByRole('group', { name: 'Channel 1, For You' }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })
  it.each([['a preview', () => previewQuery({ sources: [{ type: 'series', id: 'harbour', name: 'Harbour' }], timeZone: 'UTC', slots: [] } as never, 'seed')], ['a mix', () => mixQuery({ mix: {} as never, keep: [] })]])('stops asking for the rest of %s once that fails', async (_, query) => {
    let asked = 0
    api.mockImplementation(async () => { if (++asked > 1) throw new Error('Down'); return { pending: 3 } })
    const Page = () => <p>{useQuery(query() as never).isError ? 'Failed' : 'Asking'}</p>
    mount(<Page />); expect(await screen.findByText('Failed', {}, { timeout: 4000 })).toBeInTheDocument()
    const before = asked; await act(() => new Promise(done => setTimeout(done, 1000))); expect(asked).toBe(before)
  })
  it('is not empty because it never loaded', async () => {
    channels = []; fail('/api/channels', '/api/channels/refresh'); mount(<GuidePage {...handlers()} />)
    expect(await alert()).toBe('Couldn’t load channelsTry again'); expect(screen.queryByText('No channels yet')).toBeNull()
    channels = line(); await again(); expect(await lantern()).toBeInTheDocument()
  })
  it('offers to try again when it is opened offline', async () => {
    onlineManager.setOnline(false); mount(<GuidePage {...handlers()} />)
    expect(await alert()).toBe('Couldn’t load channelsTry again')
    act(() => onlineManager.setOnline(true)); expect(await lantern()).toBeInTheDocument()
  })
  it('stops asking twice a second once finding episodes fails', async () => {
    const answers = api.getMockImplementation()!
    api.mockImplementation(async (path: string, options?: object) => { if (path !== '/api/channels/refresh') return answers(path, options); if (sent('/refresh').length > 1) throw new Error('Down'); return { now, ready: true, pending: 3, channels } })
    mount(<GuidePage {...handlers()} />)
    expect(await alert()).toBe('Couldn’t update channelsTry again'); expect(screen.queryByText(/Finding episodes for your channels/)).toBeNull()
    const asked = sent('/refresh').length; await act(() => new Promise(done => setTimeout(done, 1300))); expect(sent('/refresh')).toHaveLength(asked)
  })
})

describe('guide', () => {
  it('opens on the first channel and names the two groups', async () => {
    const on = handlers(); mount(<GuidePage {...on} />)
    expect(await screen.findByRole('heading', { name: 'Lantern' })).toBeInTheDocument()
    expect(screen.getByText(/Because you finished Salt Road/)).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Made for you' })).getAllByRole('group')).toHaveLength(2)
    expect(within(screen.getByRole('region', { name: 'Your channels' })).getAllByRole('group')).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: 'Watch' }))
    expect(on.onWatch).toHaveBeenCalledWith('foryou')
  })
  it('selects first, then joins, and offers the beginning', async () => {
    const on = handlers(); mount(<GuidePage {...on} />)
    const cell = await screen.findByRole('button', { name: /^Orchard,.*on now/ })
    await userEvent.click(cell)
    expect(screen.getByRole('heading', { name: 'Orchard' })).toBeInTheDocument()
    expect(on.onWatch).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Start over' }))
    expect(on.onWatch).toHaveBeenCalledWith('c3', true)
    await userEvent.click(cell)
    expect(on.onWatch).toHaveBeenLastCalledWith('c3')
  })
  it('has the details of what is on, on the right episode', async () => {
    const on = handlers(); mount(<GuidePage {...on} />)
    await userEvent.click(await screen.findByRole('button', { name: /^Orchard,.*on now/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(on.onOpenMedia).toHaveBeenCalledWith(expect.objectContaining({ id: 'orchard' }), channels[2].items[0].video)
  })
  it('does not offer to join something that is on later', async () => {
    mount(<GuidePage {...handlers()} />)
    await userEvent.click(await screen.findByRole('button', { name: /^Signal,/ }))
    expect(screen.queryByRole('button', { name: 'Join now' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Details' })).toBeInTheDocument()
  })
  it('moves with the arrow keys and tunes in with Enter', async () => {
    const on = handlers(); mount(<GuidePage {...on} />)
    const harbour = await screen.findByRole('button', { name: /^Harbour,/ }); act(() => harbour.focus()); await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('button', { name: /^Orchard,/ })).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}'); expect(screen.getByRole('button', { name: /^Signal,/ })).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}{Enter}'); expect(on.onWatch).toHaveBeenCalledWith('c3')
  })
  it('hides what an episode is called and looks like until it was seen, and shows the show in its place', async () => {
    useDeviceStore.setState({ spoilers: 'titles' })
    const seen = channels[1].items[0], unseen = channels[2].items[0]
    for (const item of [seen, unseen]) Object.assign(item, { art: `/${item.id}-still.jpg`, media: { ...item.media, background: `/${item.media.id}.jpg` } })
    seen.seen = true
    mount(<GuidePage {...handlers()} />)
    await userEvent.click(await screen.findByRole('button', { name: `Orchard, ${unseen.label}, on now` }))
    expect(document.querySelector('img')).toHaveAttribute('src', '/orchard.jpg')
    expect(document.body.innerHTML).not.toContain(unseen.title)
    await userEvent.click(screen.getByRole('button', { name: `Harbour, ${seen.label}, ${seen.title}, on now` }))
    expect(document.querySelector('img')).toHaveAttribute('src', `/${seen.id}-still.jpg`)
  })
  it('leaves a poster alone: only the episode’s own picture gives something away', async () => {
    useDeviceStore.setState({ spoilers: 'pictures' })
    const item = channels[2].items[0]; Object.assign(item, { art: '/orchard-poster.jpg', media: { ...item.media, background: undefined, poster: '/orchard-poster.jpg' } })
    mount(<GuidePage {...handlers()} />)
    await userEvent.click(await screen.findByRole('button', { name: /^Orchard,.*on now/ }))
    expect(document.querySelector('img')).toHaveAttribute('src', '/orchard-poster.jpg'); expect(document.querySelector('[data-spoiler]')).toBeNull()
  })
  it('swaps the pick and keeps a ready-made channel', async () => {
    mount(<GuidePage {...handlers()} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Something else' }))
    expect(await screen.findByRole('heading', { name: 'Second Pick' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Harbour,/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Keep this channel' }))
    expect(await screen.findByText('Drama is now one of your channels')).toBeInTheDocument()
  })
  it('brings another channel in place of one that was kept, and ignores a refresh that began before', async () => {
    const answers: Array<(guide: object) => void> = []
    api.mockImplementation((base => (path: string, options?: never) => path === '/api/channels/refresh' ? new Promise(resolve => { answers.push(resolve) }) : base(path, options))(api.getMockImplementation()!))
    mount(<GuidePage {...handlers()} />)
    await userEvent.click(await screen.findByRole('button', { name: /^Harbour,/ }))
    await waitFor(() => expect(answers).toHaveLength(1))
    await userEvent.click(screen.getByRole('button', { name: 'Keep this channel' }))
    const group = (name: string) => within(screen.getByRole('region', { name })).getAllByRole('group').map(row => row.getAttribute('aria-label'))
    await waitFor(() => expect(group('Your channels')).toContain('Channel 2, Drama'))
    await waitFor(() => expect(answers).toHaveLength(2))
    const guide = { now, ready: true, pending: 0 }, before = channels
    await act(async () => { answers[0]({ ...guide, channels: before }); await Promise.resolve() })
    expect(group('Your channels')).toContain('Channel 2, Drama')
    await act(async () => { answers[1]({ ...guide, channels: [before[0], { ...before[1], kind: 'own' }, ...before.slice(2), channel(5, 'Comedy', [show('Puddle', -5, 30)], { kind: 'ready' })] }) })
    await waitFor(() => expect(group('Made for you')).toEqual(['Channel 1, For You', 'Channel 5, Comedy']))
  })
  it('is a list of what is on for phones', async () => {
    phone = true; const on = handlers(); mount(<GuidePage {...on} />)
    expect(await screen.findByRole('heading', { name: 'On now' })).toBeInTheDocument()
    expect(screen.getByText(/, then Signal$/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Rainy Days.*Orchard/ }))
    expect(on.onWatch).toHaveBeenCalledWith('c3')
  })
  it('with ready-made channels off and none made, offers both ways forward', async () => {
    channels = []; layout = { ...createDefaultBrowseLayout(), madeForYou: { search: true, channels: false } }
    mount(<GuidePage {...handlers()} />)
    expect(await screen.findByText('No channels yet')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Turn on made for you channels' }))
    await waitFor(() => expect(sent('PUT /api/settings/browse-layout')[0][1].body).toMatchObject({ madeForYou: { search: true, channels: true } }))
    await waitFor(() => expect(sent('/channels/refresh')).toHaveLength(2))
  })
  it('never asks for a stream', async () => {
    mount(<GuidePage {...handlers()} />); await screen.findByRole('heading', { name: 'Lantern' })
    expect(sent('/api/stream')).toHaveLength(0)
  })
})

describe('editor', () => {
  it('needs a name and something to play, then saves', async () => {
    const done = vi.fn()
    api.mockImplementation((base => async (path: string, options?: never) => path === '/api/channels/c3' && !(options as { method?: string } | undefined)?.method
      ? { ...channels[2], sources: [{ type: 'series', id: 'orchard', name: 'Orchard' }], timeZone: 'UTC', slots: [] } : base(path, options))(api.getMockImplementation()!))
    mount(<ChannelEditor id="c3" slots={false} onView={() => {}} onDone={done} />)
    const name = await screen.findByRole('textbox', { name: 'Channel name' })
    expect(await screen.findByText('Signal')).toBeInTheDocument()
    await userEvent.clear(name); expect(screen.getByRole('button', { name: /^Save/ })).toBeDisabled()
    await userEvent.type(name, 'Slow Sundays'); await userEvent.click(screen.getByRole('radio', { name: 'In order' }))
    await userEvent.click(screen.getByRole('radio', { name: /Waits for you/ }))
    expect(screen.getByText('Only on channels that keep going')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }))
    await waitFor(() => expect(sent('PUT /api/channels/c3')[0]?.[1].body).toMatchObject({ name: 'Slow Sundays', number: 3, order: 'inOrder', mode: 'waits', sources: [{ id: 'orchard' }] }))
  })
  it('opens a time slot in a sheet on a phone, and putting that away keeps what was set', async () => {
    phone = true
    const slot = { id: 's1', days: [0], start: '20:30', count: 2, order: 'inOrder', sources: [{ type: 'series', id: 'orchard', name: 'Orchard', background: '/broken.jpg', poster: '/poster.jpg' }] }
    api.mockImplementation((base => async (path: string, options?: { method?: string }) => path === '/api/channels/c3' && !options?.method ? { ...channels[2], sources: slot.sources, timeZone: 'UTC', slots: [slot] } : base(path, options))(api.getMockImplementation()!))
    mount(<Editor id="c3" start={{ slots: true }} />)
    const sheet = () => screen.findByRole('dialog', { name: 'Time slot' })
    const away = async () => { fireEvent.click((await sheet()).querySelector('[data-slot="dialog-handle"]')!); await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()) }
    await userEvent.click(await screen.findByRole('button', { name: /^Orchard, Monday/ }))
    expect(await sheet()).toHaveAttribute('data-sheet')
    fireEvent.error((await sheet()).querySelector('img')!)
    expect((await sheet()).querySelector('img')).toHaveAttribute('src', '/poster.jpg')
    await userEvent.click(screen.getByRole('button', { name: 'Friday' }))
    await away()
    expect(screen.getByRole('button', { name: /^Orchard, Friday/ })).toBeInTheDocument()
    // One without shows is not part of the channel yet, and stays where it was put.
    await userEvent.click(screen.getByRole('button', { name: /Add slot/ }))
    expect(await screen.findByRole('searchbox', { name: 'Search shows and films' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    fireEvent.change(within(await sheet()).getByLabelText('Starts'), { target: { value: '07:15' } })
    await away()
    await userEvent.click(screen.getByRole('button', { name: /^Choose shows, .* at 07:15/ }))
    expect(within(await sheet()).getByLabelText('Starts')).toHaveValue('07:15')
  })
  it('keeps the show picker open when the screen turns under it, and returns focus after it', async () => {
    const turned = new Set<() => void>()
    vi.stubGlobal('matchMedia', () => ({ matches: phone, addEventListener: (_: string, changed: () => void) => turned.add(changed), removeEventListener: (_: string, changed: () => void) => turned.delete(changed) }))
    mount(<Editor start={{ slots: true }} />)
    await userEvent.click(await screen.findByRole('button', { name: /Add slot/ }))
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Search shows and films' }), 'sal')
    act(() => { phone = true; turned.forEach(changed => changed()) })
    expect(screen.getByRole('searchbox', { name: 'Search shows and films' })).toHaveValue('sal')
    expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Back to the channel' }))
    expect(await screen.findByRole('dialog', { name: 'Time slot' })).toHaveAttribute('data-sheet')
    await userEvent.click(screen.getByRole('button', { name: 'Change or add shows' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Change or add shows' })).toHaveFocus())
  })
  it('says when a time slot has nothing to play', async () => {
    const slot = { id: 's1', days: [0], start: '20:30', count: 2, order: 'inOrder', sources: [{ list: 'l1', name: 'Empty list' }] }
    api.mockImplementation((base => async (path: string, options?: { method?: string }) => path === '/api/channels/c3' && !options?.method ? { ...channels[2], sources: [{ type: 'series', id: 'orchard', name: 'Orchard' }], timeZone: 'UTC', slots: [slot] }
      : path === '/api/channels/preview' ? { now, pending: 0, slots: [{ id: 's1', times: [] }], titles: [], items: [show('Orchard', 0, 45)] } : base(path, options))(api.getMockImplementation()!))
    mount(<ChannelEditor id="c3" slots onView={() => {}} onDone={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: /^Empty list, Monday/ }))
    expect(await screen.findByText('Nothing here to play yet. Change or add shows.')).toBeInTheDocument()
  })
  it('starts a new channel on a free number after the ready-made ones', async () => {
    mount(<ChannelEditor slots={false} onView={() => {}} onDone={() => {}} />)
    expect(await screen.findByRole('textbox', { name: 'Channel number' })).toHaveValue('5')
    expect(screen.getByText('What’s on will show here once you add something.')).toBeInTheDocument()
    expect(sent('/preview')).toHaveLength(0)
  })
})

describe('watching', () => {
  const watch = (id = 'c3', more = {}) => { const on = { onTuned: vi.fn(), onBack: vi.fn() }; mount(<WatchPage onHome={() => {}} onOpenMedia={openMedia} id={id} startOver={false} {...on} {...more} />); return on }
  const player = () => screen.findByTestId('player')
  const key = (name: string) => fireEvent.keyDown(window, { key: name })
  const wait = (ms: number) => act(() => new Promise(resolve => setTimeout(resolve, ms)))

  it('joins partway in and marks the playback as a channel', async () => {
    watch(); const video = await player()
    expect(Number(video.dataset.start)).toBeGreaterThanOrEqual(1800); expect(Number(video.dataset.start)).toBeLessThan(1815)
    expect(video.dataset.channel).toBe('true')
  })
  it('starts over from the beginning', async () => { watch('c3', { startOver: true }); expect((await player()).dataset.start).toBe('0') })
  it('resumes a channel that waits, and saves its place', async () => {
    channels[0].position = 600; watch('foryou'); expect((await player()).dataset.start).toBe('600')
    act(() => drive({ status: 'ready', duration: 3600, currentTime: 600 })); act(() => drive({ currentTime: 620 }))
    await waitFor(() => expect(sent('/playing').at(-1)?.[1].body).toEqual({ item: channels[0].items[0].id, position: 620 }))
  })
  it('asks for streams only on the channel the viewer stops on', async () => {
    const on = watch('c2'); await player()
    const before = sent('/api/stream').length
    key('ArrowDown'); key('ArrowDown')
    expect(screen.getByRole('button', { name: /Night Ferry/ })).toHaveAttribute('aria-current', 'true')
    await wait(500); expect(on.onTuned).not.toHaveBeenCalled(); expect(sent('/api/stream')).toHaveLength(before)
    await waitFor(() => expect(on.onTuned).toHaveBeenCalledWith('c4'), { timeout: 1500 })
    await waitFor(() => expect(screen.getByTestId('player').dataset.video).toBe('Night Ferry'))
    expect(on.onTuned).toHaveBeenCalledTimes(1)
    expect(sent('/api/stream').some(([path]) => /orchard/i.test(path))).toBe(false)
  })
  it('keeps playing when the viewer comes back to the same channel', async () => {
    const on = watch(); await player(); key('ArrowUp'); key('ArrowDown'); await wait(1200)
    expect(on.onTuned).not.toHaveBeenCalled()
  })
  it('reports the real length and goes on when the programme had already ended', async () => {
    watch(); const first = (await player()).dataset.video
    act(() => drive({ status: 'ready', duration: 1500, currentTime: 1499 }))
    await waitFor(() => expect(screen.getByTestId('player').dataset.video).not.toBe(first))
    expect(sent('/playing')[0][1].body).toMatchObject({ duration: 1500 }); expect(screen.getByTestId('player').dataset.start).toBe('0')
  })
  it('plays the next programme from its beginning', async () => {
    watch(); await player(); act(() => drive({ status: 'ready', duration: 2700, currentTime: 1800 })); act(() => endProgramme())
    await waitFor(() => expect(screen.getByTestId('player').dataset.video).toMatch(/^Signal/)); expect(screen.getByTestId('player').dataset.start).toBe('0')
  })
  it('goes on even when a report is never answered', async () => {
    const limit = new AbortController(); vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal)
    api.mockImplementation((base => (path: string, options?: { signal?: AbortSignal }) => path.endsWith('/playing')
      ? new Promise((_, reject) => { options?.signal?.addEventListener('abort', () => reject(new Error('Too slow')), { once: true }) }) : base(path, options))(api.getMockImplementation()!))
    watch(); await player(); act(() => drive({ status: 'ready', duration: 2700, currentTime: 2690 })); act(() => endProgramme())
    await waitFor(() => expect(sent('/playing')).toHaveLength(1)); await wait(50); act(() => limit.abort())
    await waitFor(() => expect(screen.getByTestId('player').dataset.video).toMatch(/^Signal/)); vi.restoreAllMocks()
  })
  it('marks an episode watched at the end only when at least half was seen', async () => {
    channels[2].items[0] = show('Orchard', 0, 1)
    watch('c3', { startOver: true }); await player()
    act(() => drive({ status: 'ready', duration: 40, currentTime: 0 }))
    for (let time = 2; time <= 38; time += 2) act(() => drive({ currentTime: time }))
    await waitFor(() => expect(sent('watch').some(([, options]) => options?.method && options.body.watched)).toBe(true))
  })
  it('does not mark it watched after joining for the last minutes', async () => {
    watch(); await player(); act(() => drive({ status: 'ready', duration: 1840, currentTime: 1800 }))
    for (let time = 1802; time <= 1838; time += 2) act(() => drive({ currentTime: time }))
    await wait(50); expect(sent('watch').some(([, options]) => options?.body?.watched)).toBe(false)
  })
  it('stops at a short notice from a provider instead of running through the channel, and keeps nothing from it', async () => {
    watch('foryou', { startOver: true }); await player()
    act(() => drive({ status: 'ready', duration: 62, currentTime: 0 }))
    for (let time = 2; time <= 60; time += 2) act(() => drive({ currentTime: time }))
    act(() => endProgramme())
    expect(await screen.findByText('Lantern can’t be played right now')).toBeInTheDocument()
    expect(sent('/playing')).toHaveLength(0); expect(sent('watch').some(([, options]) => options?.body?.watched)).toBe(false)
    expect(sent('/api/stream').some(([path]) => /low/i.test(path))).toBe(false)
    expect(within(screen.getByRole('list', { name: 'Sources tried' })).getByText('Sent a placeholder clip, not the video')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' })); expect((await player()).dataset.video).toMatch(/^Lantern/)
  })
  it('says plainly when no source works, and offers what is next or another channel', async () => {
    streams = []; watch()
    expect(await screen.findByText('Orchard can’t be played right now')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Another channel' }))
    expect(screen.getByRole('navigation', { name: 'Channels' })).toBeInTheDocument()
    streams = [{ url: 'https://media.example/clip.mp4', name: 'Example 1080p' }]
    await userEvent.click(screen.getByRole('button', { name: 'Play Signal instead' }))
    await waitFor(() => expect(screen.getByTestId('player').dataset.video).toMatch(/^Signal/))
  })
  it('says what was tried when playback itself fails, and leads to the other sources and the details', async () => {
    streams = [{ url: 'https://media.example/clip.mp4', name: 'Example', title: 'Orchard.S01E09.1080p.WEB-DL-GRP\n2 GB' }]
    watch(); await player(); act(() => drive({ failed: true }))
    expect(screen.getByText('Orchard can’t be played right now')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Sources tried' })).getByText('Video not found')).toBeInTheDocument()
    expect(screen.getByText('1080p WEB-DL, 2.0 GB, Example')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Choose a source' })); expect(openSources).toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Details' })); expect(openMedia).toHaveBeenCalledWith(expect.objectContaining({ id: 'orchard' }), channels[2].items[0].video)
  })
  it('lets the viewer choose when Wadi finds nothing it would play by itself', async () => {
    streams = [{ url: 'https://media.example/cam.mp4', name: 'Example', title: 'Orchard.S01E09.HDCAM-GRP' }]; watch()
    await userEvent.click(await screen.findByRole('button', { name: 'Choose a source' }))
    const sheet = within(await screen.findByRole('dialog', { name: /Sources/ }))
    const hidden = sheet.queryByRole('button', { name: /hidden by your rules/i }); if (hidden) await userEvent.click(hidden)
    await userEvent.click((await sheet.findAllByRole('button', { name: /CAM/i }))[0])
    expect((await player()).dataset.url).toBe('https://media.example/cam.mp4')
  })
  /** The dialog of sources, from a screen with nothing Wadi would play by itself. */
  const chooser = async () => { await userEvent.click(await screen.findByRole('button', { name: 'Choose a source' })); return screen.findByRole('dialog', { name: /Sources/ }) }
  const camera = { url: 'https://media.example/cam.mp4', name: 'Example', title: 'Orchard.S01E09.HDCAM-GRP' }
  it('waits for the viewer while they are choosing, and plays its own pick once they stop', async () => {
    streams = [camera]; watch(); const dialog = await chooser()
    streams = [camera, { url: 'https://media.example/late.mp4', name: 'Example 1080p', title: 'Clip 1080p' }]
    await userEvent.click(within(dialog).getByRole('button', { name: 'Look for sources again' }))
    await within(dialog).findByRole('region', { name: '1080p' })
    expect(screen.queryByTestId('player')).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect((await player()).dataset.url).toBe('https://media.example/late.mp4')
  })
  it('changes channel with the keys only when the list of sources is closed', async () => {
    streams = [camera]; const on = watch(); const dialog = await chooser()
    fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Close' }), { key: '2' }); key('2'); key('Enter')
    expect(on.onTuned).not.toHaveBeenCalled(); expect(screen.queryByRole('navigation', { name: 'Channels' })).toBeNull()
    await userEvent.keyboard('{Escape}'); await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: 'Choose a source' })).toHaveFocus()
    key('2'); key('Enter'); expect(on.onTuned).toHaveBeenCalledWith('c2')
    await screen.findByText('Harbour can’t be played right now'); expect(screen.queryByRole('dialog')).toBeNull()
  })
  it('plays a chosen source from where a waiting channel was left, and from the start once a programme’s time is over', async () => {
    streams = [camera]; channels[0].position = 600; watch('foryou'); let dialog = within(await chooser())
    await userEvent.click(dialog.getByRole('button', { name: /^Camera/ }))
    expect((await player()).dataset.start).toBe('600'); cleanup()
    watch(); dialog = within(await chooser()); vi.useFakeTimers({ toFake: ['Date'], now: (now + 16 * 60) * 1000 })
    await userEvent.click(dialog.getByRole('button', { name: /^Camera/ }))
    expect((await player()).dataset.start).toBe('0')
  })
  it('says so when the addons did not answer, and never shows a link', async () => {
    api.mockImplementation((base => async (path: string) => { if (path.startsWith('/api/stream')) throw new Error('Too slow'); return base(path) })(api.getMockImplementation()!))
    watch(); expect(await screen.findByText('None of your addons answered.', undefined, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Choose a source' })).toBeNull(); cleanup(); client.clear()
    serve(); streams = [{ url: 'https://media.example/private-token', name: 'Example', title: 'https://media.example/private-token' }]
    watch(); await player(); act(() => drive({ failed: true, error: 'GET https://media.example/private-token failed' }))
    expect(screen.getByRole('list', { name: 'Sources tried' })).toHaveTextContent('Example')
    expect(document.body.textContent).not.toContain('private-token')
  })
  it('does not blame the addons, or offer another programme, for a problem on this computer', async () => {
    watch(); await player(); act(() => drive({ failed: true, error: 'This computer is offline.' }))
    expect(screen.getByRole('alert')).toHaveTextContent('You\'re offline')
    expect(screen.queryByText(/None of your addons/)).toBeNull()
    expect(screen.queryByRole('button', { name: /instead/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
  it('keeps the picture while the source changes, once the programme has begun', async () => {
    watch(); await player()
    expect(screen.getByText('Tuning in…')).toBeInTheDocument()
    act(() => drive({ status: 'ready', duration: 2700, currentTime: 1800 }))
    expect(screen.queryByText('Tuning in…')).not.toBeInTheDocument()
    act(() => drive({ status: 'loading', duration: 0, currentTime: 1800 }))
    expect(screen.queryByText('Tuning in…')).not.toBeInTheDocument()
  })
  it('does not lose the place of a channel that waits while another source is still loading', async () => {
    channels[0].position = 600; watch('foryou'); await player()
    act(() => drive({ status: 'ready', duration: 3600, currentTime: 620 }))
    act(() => drive({ status: 'loading', duration: 0, currentTime: 0 })); act(() => drive({ status: 'ready', duration: 3600, currentTime: 640 }))
    await waitFor(() => expect(sent('/playing').at(-1)?.[1].body).toMatchObject({ position: 640 }))
    expect(sent('/playing').some(([, options]) => options?.body?.position === 0)).toBe(false)
  })
  describe('when the viewer moves on while a programme is ending', () => {
    /** Ends the programme on screen while the server holds back its answer: to the report that it is over on a channel that waits, to an earlier one on a channel that keeps going. */
    const ending = async (id: string) => {
      const on = watch(id); await player()
      let release = () => {}
      const held = new Promise<void>(resolve => { release = resolve }), waits = id === 'foryou'
      api.mockImplementation((base => async (path: string, options?: { body?: { ended?: boolean } }) => {
        if (path.endsWith('/playing') && (!waits || options?.body?.ended)) await held
        return base(path, options)
      })(api.getMockImplementation()!))
      act(() => drive({ status: 'ready', duration: 3600, currentTime: 3590 })); act(() => endProgramme())
      await waitFor(() => expect(sent('/playing').some(([, options]) => !waits || options.body.ended)).toBe(true))
      return { on, answer: async () => { release(); await wait(100) } }
    }
    const switchToDrama = async () => { key('2'); key('Enter'); await waitFor(() => expect(screen.getByTestId('player').dataset.video).toMatch(/^Harbour/)) }

    it.each([['waits', 'foryou'], ['keeps going', 'c3']])('leaves the new channel alone when the old one %s', async (_, id) => {
      const { answer } = await ending(id); await switchToDrama(); await answer()
      expect(screen.getByTestId('player').dataset.video).toMatch(/^Harbour/)
    })
    it('still fills the old channel up when it is running out', async () => {
      const { answer } = await ending('foryou'); await switchToDrama()
      const before = sent('/refresh').length; await answer()
      expect(sent('/refresh').length).toBeGreaterThan(before)
    })
    it('does not ask on the new channel whether they are still watching', async () => {
      const { answer } = await ending('foryou'); await switchToDrama()
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 5 * 3_600_000 }); await answer()
      expect(screen.queryByRole('alertdialog')).toBeNull(); expect(screen.getByTestId('player')).toBeInTheDocument()
    })
    it.each([['on another channel', switchToDrama], ['on another page', async () => cleanup()]])('does not open the guide when they are %s', async (_, leave) => {
      const { on, answer } = await ending('foryou')
      channels[0] = { ...channels[0], items: [] }
      await leave(); await answer()
      expect(on.onBack).not.toHaveBeenCalled()
    })
  })
  it('stays fullscreen from one programme and channel to the next, and leaves it with the player', async () => {
    fakeFullscreen(); watch(); await player(); await toggleAppFullscreen()
    act(() => endProgramme()); await waitFor(() => expect(screen.getByTestId('player').dataset.video).toMatch(/^Signal/))
    expect(document.fullscreenElement).not.toBeNull()
    key('2'); key('Enter'); await waitFor(() => expect(screen.getByTestId('player').dataset.video).toMatch(/^Harbour/))
    expect(document.fullscreenElement).not.toBeNull()
    cleanup(); await waitFor(() => expect(document.fullscreenElement).toBeNull())
  })
  it('stays fullscreen after the player when it was so before', async () => {
    fakeFullscreen(); await toggleAppFullscreen(); watch(); await player()
    await toggleAppFullscreen(); await toggleAppFullscreen(); cleanup(); await wait(20)
    expect(document.fullscreenElement).not.toBeNull()
  })
  it('stays fullscreen after the player when it was opened on the way in', async () => {
    fakeFullscreen()
    const enter = document.documentElement.requestFullscreen, ready = Promise.withResolvers<void>()
    vi.spyOn(Element.prototype, 'requestFullscreen').mockImplementation(async function (this: Element) { await ready.promise; await enter.call(this) })
    const entered = toggleAppFullscreen(); watch(); await player()
    ready.resolve(); await entered; cleanup(); await wait(20)
    expect(document.fullscreenElement).not.toBeNull()
  })
  it('starts over and gets back to live', async () => {
    watch(); await player(); act(() => drive({ status: 'ready', duration: 2700, currentTime: 1800 }))
    await userEvent.click(screen.getByRole('button', { name: 'Start over' })); expect(seek).toHaveBeenCalledWith(0)
    act(() => drive({ currentTime: 1 })); await userEvent.click(screen.getByRole('button', { name: 'Back to live' }))
    expect(seek.mock.calls.at(-1)?.[0]).toBeGreaterThan(1790)
  })
})

describe('are you still watching', () => {
  const HOUR = 3_600_000
  const at = (ms: number) => vi.useFakeTimers({ toFake: ['Date'], now: now * 1000 + ms })
  const watch = (id: string) => { const on = { onTuned: vi.fn(), onBack: vi.fn() }; mount(<WatchPage onHome={() => {}} onOpenMedia={openMedia} id={id} startOver={false} {...on} />); return on }
  const question = () => screen.findByRole('alertdialog', { name: 'Are you still watching?' })
  const playing = async (name: RegExp) => { await waitFor(() => expect(screen.getByTestId('player').dataset.video).toMatch(name)); return screen.getByTestId('player') }
  /** Nothing pressed for this long, then the programme on screen ends. */
  const endAfter = (hours: number) => { const time = Date.now(); vi.setSystemTime(time - hours * HOUR); noteInput(); vi.setSystemTime(time); act(() => endProgramme()) }
  beforeEach(() => { at(0); useAutoPlayback.getState().reset() })
  afterEach(() => useAutoPlayback.getState().reset())

  it('stops at the end of a programme, and joins what is on by the time of the answer', async () => {
    const on = watch('c3'); await playing(/^Orchard/); act(() => drive({ status: 'ready', duration: 2700, currentTime: 2690 }))
    const asked = sent('/api/stream').length
    endAfter(3)
    expect(await question()).toHaveAccessibleDescription('Next: Signal, S1 E6')
    expect(screen.getByRole('button', { name: 'Keep watching' })).toHaveFocus()
    expect(screen.queryByTestId('player')).toBeNull()
    at(70 * 60_000)
    await waitFor(() => expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription('On now: Tides, S1 E7'), { timeout: 3000 })
    act(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')) })
    // Up and down would change channel, and that asks for a stream.
    fireEvent.keyDown(screen.getByRole('button', { name: 'Keep watching' }), { key: 'ArrowDown' })
    await act(() => new Promise(resolve => setTimeout(resolve, 1200)))
    expect(sent('/api/stream')).toHaveLength(asked); expect(on.onTuned).not.toHaveBeenCalled()
    await userEvent.keyboard('{Enter}')
    const start = Number((await playing(/^Tides/)).dataset.start); expect(start).toBeGreaterThanOrEqual(600); expect(start).toBeLessThan(620)
    expect(sent('/api/stream').some(([path]) => /signal/i.test(path))).toBe(false)
  })
  it('keeps the place of a channel that waits, and plays its next programme from the start', async () => {
    api.mockImplementation((base => async (path: string, options?: { body?: { ended?: boolean } }) => {
      if (path.endsWith('/playing') && options?.body?.ended) channels = [{ ...channels[0], position: 0, items: channels[0].items.slice(1) }, ...channels.slice(1)]
      return base(path, options)
    })(api.getMockImplementation()!))
    channels[0].position = 600; watch('foryou'); const first = channels[0].items[0].id
    await playing(/^Lantern/); act(() => drive({ status: 'ready', duration: 3600, currentTime: 3590 })); endAfter(5)
    expect(await question()).toHaveAccessibleDescription('Next: Low Water, S1 E2')
    expect(sent('/playing').at(-1)![1].body).toEqual({ item: first, position: 0, ended: true })
    at(9 * HOUR); await userEvent.click(screen.getByRole('button', { name: 'Keep watching' }))
    expect((await playing(/^Low Water/)).dataset.start).toBe('0')
    expect(sent('/playing').filter(([, options]) => options.body.ended)).toHaveLength(1)
  })
  it('goes back to the guide', async () => {
    const on = watch('c3'); await playing(/^Orchard/); endAfter(3); await question()
    await userEvent.click(screen.getByRole('button', { name: 'Back to the guide' })); expect(on.onBack).toHaveBeenCalledOnce()
  })
  it('counts on from one programme to the next', async () => {
    watch('c3'); await playing(/^Orchard/); endAfter(2); await playing(/^Signal/)
    at(HOUR); act(() => endProgramme()); await question()
  })
  it('starts counting again when someone touches anything', async () => {
    watch('c3'); await playing(/^Orchard/); endAfter(2); await playing(/^Signal/)
    fireEvent.pointerDown(document.body); at(HOUR); act(() => endProgramme()); await playing(/^Tides/)
  })
  it('goes on by itself while the setting is off', async () => {
    useAutoPlayback.getState().update({ askStillWatching: false })
    watch('c3'); await playing(/^Orchard/); endAfter(12); await playing(/^Signal/)
  })
  it('still counts what just ended as watched', async () => {
    channels[2].items[0] = show('Orchard', 0, 1, { id: channels[2].items[0].id })
    watch('c3'); await playing(/^Orchard/); act(() => drive({ status: 'ready', duration: 40, currentTime: 0 }))
    for (let time = 2; time <= 38; time += 2) act(() => drive({ currentTime: time }))
    endAfter(3); await question()
    expect(sent('watch').filter(([, options]) => options?.body?.watched)).toHaveLength(1)
  })
})

describe('addresses', () => {
  it('keep the same path while a draft or a channel is open, because the page is rebuilt when the path changes', async () => {
    mount(<ChannelsArea onOpenMedia={() => {}} path="new" />)
    await userEvent.click(await screen.findByRole('button', { name: /Time slots/ }))
    expect(navigate).toHaveBeenLastCalledWith({ to: '/channels/$', params: { _splat: 'new' }, search: { slots: true }, replace: false })
    cleanup(); mount(<ChannelsArea onOpenMedia={() => {}} path="watch" channel="c2" />); await screen.findByTestId('player')
    fireEvent.keyDown(window, { key: 'ArrowDown' }); fireEvent.keyDown(window, { key: 'Enter' })
    expect(navigate).toHaveBeenLastCalledWith({ to: '/channels/$', params: { _splat: 'watch' }, search: { channel: 'c3' }, replace: true })
  })
})
