import { afterEach, describe, expect, it, vi } from 'vitest'

import { externalPlayerLink, externalPlayerName, externalPlayers, openExternalPlayback, startsPartway } from './external-players'

const source = 'https://media.example/a.mkv?token=a%2Fb&part=1', encoded = encodeURIComponent(source)
const plain = 'media.example/a.mkv?token=a%2Fb&part=1'
const agents = { android: 'Mozilla/5.0 (Linux; Android 16) Mobile', iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)', computer: 'Mozilla/5.0 (Windows NT 10.0)' }
const using = (agent: keyof typeof agents) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agents[agent])
const preferences = (external_player_preset: string, external_player_template = '') => ({ stream_action: 'external' as const, external_player_preset, external_player_template })
const link = (preset: string, startAt?: number) => externalPlayerLink(source, preferences(preset), startAt)
const intent = (app: string, extra = '') => `intent://${plain}#Intent;package=${app};type=video/*;scheme=https;${extra}end`
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('where another player starts', () => {
  // Each has a documented way to say it. The pull request that added this lists where.
  it.each([
    ['android', 'vlc', intent('org.videolan.vlc'), intent('org.videolan.vlc', 'i.position=1930000;'), intent('org.videolan.vlc', 'B.from_start=true;')],
    ['android', 'mxplayer', intent('com.mxtech.videoplayer.ad'), intent('com.mxtech.videoplayer.ad', 'i.position=1930000;'), intent('com.mxtech.videoplayer.ad', 'i.position=0;')],
    ['android', 'justplayer', intent('com.brouken.player'), intent('com.brouken.player', 'i.position=1930000;'), intent('com.brouken.player', 'i.position=0;')],
    ['iphone', 'infuse', `infuse://x-callback-url/play?url=${encoded}`, `infuse://x-callback-url/play?url=${encoded}&position=1930`, `infuse://x-callback-url/play?url=${encoded}&position=0`],
    ['iphone', 'vidhub', `open-vidhub://x-callback-url/open?url=${encoded}`, `open-vidhub://x-callback-url/play?url=${encoded}&position=1930`, `open-vidhub://x-callback-url/play?url=${encoded}&position=0`],
  ] as const)('on %s, %s is told', (agent, preset, without, partway, beginning) => {
    using(agent)
    expect([link(preset), link(preset, 1930.8), link(preset, 0)]).toEqual([without, partway, beginning])
    expect(startsPartway(preferences(preset))).toBe(true)
  })
  it.each([
    ['iphone', 'vlc', `vlc-x-callback://x-callback-url/stream?url=${encoded}`], ['computer', 'vlc', `vlc://${source}`],
    ['computer', 'mpv', `mpv://${source}`], ['computer', 'iina', `iina://weblink?url=${encoded}`], ['iphone', 'outplayer', `outplayer://${plain}`],
    ['iphone', 'moonplayer', `moonplayer://open?url=${source}`], ['iphone', 'cineultra', `cineultra://playback?url=${encoded}`],
    ['android', 'choose', `intent://${plain}#Intent;type=video/*;scheme=https;end`],
  ] as const)('on %s, %s gets the same link either way', (agent, preset, expected) => {
    using(agent)
    expect([link(preset), link(preset, 1930), link(preset, 0)]).toEqual([expected, expected, expected])
    expect(startsPartway(preferences(preset))).toBe(false)
  })
  it('adds nothing to a link of your own, and has none for a playlist', () => {
    const own = preferences('custom', 'myplayer://play?url={url}')
    expect(externalPlayerLink(source, own, 1930)).toBe(`myplayer://play?url=${encoded}`)
    expect(externalPlayerLink(source, preferences('custom', 'vlc://'))).toBeNull()
    expect([startsPartway(own), startsPartway(preferences('m3u')), link('m3u', 1930)]).toEqual([false, false, null])
  })
  it('gives the desktop app only links that it opens without asking', async () => {
    using('computer')
    const openExternal = vi.fn(async () => {}); vi.stubGlobal('wadiDesktop', { openExternal })
    for (const { id } of externalPlayers.filter(player => !['choose', 'mxplayer', 'justplayer', 'm3u', 'custom'].includes(player.id))) for (const startAt of [undefined, 0, 1930]) await openExternalPlayback(source, preferences(id), startAt)
    const schemes = new Set(openExternal.mock.calls.map(([url]: string[]) => url.split(':')[0]))
    // The same list as player-link.mjs in the desktop app.
    expect([...schemes].sort()).toEqual(['cineultra', 'iina', 'infuse', 'moonplayer', 'mpv', 'open-vidhub', 'outplayer', 'vlc'])
  })
})

it('never repeats the private link when it can’t be opened', async () => {
  const refuse = (url: string) => { throw new Error(`Invalid URL ${url}`) }
  vi.stubGlobal('window', { location: { assign: refuse } }); await expect(openExternalPlayback(source, preferences('mpv'))).rejects.toThrow(/^Could not open that player\./)
  vi.stubGlobal('window', { wadiDesktop: { openExternal: async (url: string) => refuse(url) } }); await expect(openExternalPlayback(source, preferences('mpv'))).rejects.toThrow(/^Could not open that player\./)
})

it('names a player only when it knows which one opens', () => {
  expect(['vlc', 'iina', 'choose', 'custom', 'm3u'].map(id => externalPlayerName(preferences(id)))).toEqual(['VLC', 'IINA', null, null, null])
})
