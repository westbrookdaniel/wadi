import { describe, expect, it } from 'vitest'
import { defaultAutoPlayback } from '@/store/auto-playback'
import { nextReleasedEpisode, patienceFor, rankStreams } from './auto-pick'
import type { Episode } from './types'

const settings = { ...defaultAutoPlayback, enabled: true }
describe('automatic stream selection', () => {
  it('ranks a preferred eligible stream ahead of larger higher resolution options', () => {
    const ranked = rankStreams([{ url: 'https://test/4k', title: '2160p HEVC 20 GB English' }, { url: 'https://test/hd', title: '1080p H.264 2 GB English' }], settings)
    expect(ranked[0].stream.url).toBe('https://test/hd')
  })
  it('never recommends magnets, excluded words, camera copies, or streams beyond hard limits', () => {
    const ranked = rankStreams([{ url: 'magnet:?xt=urn:1', title: '1080p' }, { url: 'https://test/cam', title: '1080p HDCAM' }, { url: 'https://test/large', title: '2160p 20 GB' }, { url: 'https://test/bad', title: '1080p unwanted' }], { ...settings, maxResolution: 1080, excludedWords: 'unwanted' })
    expect(ranked.every(row => !row.eligible)).toBe(true)
  })
  it('preserves ties and respects unknown metadata and language aliases', () => {
    const streams = [{ url: 'https://test/a' }, { url: 'https://test/b', language: 'eng' }]
    expect(rankStreams(streams, settings)[0].stream).toBe(streams[0])
    expect(rankStreams(streams, { ...settings, language: 'en' })[0].stream).toBe(streams[1])
    expect(rankStreams(streams, { ...settings, allowUnknown: false }).every(row => !row.eligible)).toBe(true)
  })
})
describe('next episode eligibility', () => {
  const episode = (id: string, n: number, released?: string): Episode => ({ id, title: id, season: 1, episode: n, released })
  const now = Date.parse('2026-09-20T12:00:00Z')
  it('matches provider aliases and only advances to the immediate released episode', () => {
    const current = { ...episode('one', 1), videoIds: ['provider:one'] }
    const next = episode('two', 2, '2026-09-19')
    expect(nextReleasedEpisode([next, current], 'provider:one', now)).toBe(next)
    expect(nextReleasedEpisode([current, episode('two', 2), episode('three', 3, '2026-09-19')], 'one', now)).toBeNull()
    expect(nextReleasedEpisode([episode('one', 1), episode('two', 2, '2026-09-19T01:00Z')], 'one', now)?.id).toBe('two')
  })
  it('rejects uncertain, conflicting and invalid releases and does not wrap at the finale', () => {
    for (const next of [episode('two', 2, '2026-09-20'), episode('two', 2, '2026-02-30'), { ...episode('two', 2, '2026-09-19'), releaseConflicting: true }]) expect(nextReleasedEpisode([episode('one', 1), next], 'one', now)).toBeNull()
    expect(nextReleasedEpisode([episode('one', 1)], 'one', now)).toBeNull()
  })
})

it('always prefers eligible cached streams, while cached-only never selects an unmarked stream', () => {
  const streams = [{ url: 'https://test/best', title: '1080p English 1 GB' }, { url: 'https://test/cached', name: 'Provider ⚡️', title: '720p English 2 GB' }, { url: 'https://test/oversize', title: '⚡ 2160p English' }]
  const preferences = { ...settings, maxResolution: 1080 }
  expect(rankStreams(streams, { ...preferences, cachedMode: 'prefer' })[0].stream.url).toBe('https://test/cached')
  expect(rankStreams(streams, { ...preferences, cachedMode: 'only' }).filter(row => row.eligible).map(row => row.stream.url)).toEqual(['https://test/cached'])
  expect(rankStreams(streams, { ...preferences, cachedMode: 'only', cachedIndicator: '' }).filter(row => row.eligible).map(row => row.stream.url)).toEqual(['https://test/cached'])
  expect(rankStreams(streams, preferences)[0].stream.url).toBe('https://test/best')
})
it('matches literal custom markers without mistaking uncached for cached', () => {
  const streams = [{ url: 'https://test/no', description: 'uncached' }, { url: 'https://test/yes', description: 'CACHED · 1080p' }]
  expect(rankStreams(streams, { ...settings, cachedMode: 'only', cachedIndicator: 'cached' }).filter(row => row.eligible).map(row => row.stream.url)).toEqual(['https://test/yes'])
  expect(rankStreams([{ url: 'https://test/literal', title: '[RD+]' }], { ...settings, cachedMode: 'only', cachedIndicator: '[RD+]' })[0].eligible).toBe(true)
})
it('keeps existing saved preferences when adding cached defaults', async () => {
  const { autoPlaybackSchema } = await import('@/store/auto-playback')
  const oldSettings = { enabled: true, skipSelection: true, preferredResolution: 720, qualityWeight: 55 }
  expect(autoPlaybackSchema.parse(oldSettings)).toMatchObject({ ...oldSettings, cachedMode: 'any', cachedIndicator: '⚡' })
})

it('prefers the season release family without bypassing hard rules or a season opt-out', () => {
  const streams = [
    { url: 'https://test/a', title: '1080p', behaviorHints: { bingeGroup: 'other' } },
    { url: 'https://test/b', title: '720p', behaviorHints: { bingeGroup: 'season' } },
    { url: 'https://test/c', title: '2160p', behaviorHints: { bingeGroup: 'season' } },
  ]
  const preferences = { ...settings, maxResolution: 1080 }
  expect(rankStreams(streams, preferences, { bingeGroup: 'season' })[0].stream.url).toBe('https://test/b')
  expect(rankStreams(streams, preferences, { bingeGroup: 'season' }).find(row => row.stream.url === 'https://test/c')?.eligible).toBe(false)
  expect(rankStreams(streams, preferences, { bingeGroup: 'season', preferBingeGroup: false })[0].stream.url).toBe('https://test/a')
})

it('uses device compatibility hints and learned results only when their settings are enabled', () => {
  const streams = [{ url: 'https://test/hevc', title: '1080p HEVC' }, { url: 'https://test/h264', title: '1080p H.264' }]
  expect(rankStreams(streams, settings, { desktop: false })[0].stream.url).toBe('https://test/h264')
  expect(rankStreams(streams, settings, { desktop: true })[0].stream.url).toBe('https://test/hevc')
  const context = { reliability: (stream: { url?: string }) => stream.url?.includes('h264') ? 20 : -20 }
  expect(rankStreams(streams, settings, context)[0].stream.url).toBe('https://test/h264')
  expect(rankStreams(streams, { ...settings, learnSourceReliability: false }, context)[0].stream.url).toBe('https://test/hevc')
})

describe('sources that have to download first', () => {
  const url = (id: string) => `https://test/${id}`
  const eligible = (rows: ReturnType<typeof rankStreams>) => rows.filter(row => row.eligible).map(row => row.stream.url)
  const only = { ...settings, cachedMode: 'only' as const }

  it('come last however good they are, and still count when nothing else does', () => {
    const streams = [{ url: url('wait'), name: '[RD download]', title: '1080p English 1 GB' }, { url: url('plain'), title: '480p' }]
    expect(eligible(rankStreams(streams, settings))).toEqual([url('plain'), url('wait')])
    expect(eligible(rankStreams(streams, { ...settings, cachedMode: 'prefer' }))).toEqual([url('plain'), url('wait')])
    expect(rankStreams(streams, settings).some(row => row.hidden)).toBe(false)
  })
  it('are left out by "only", without leaving nothing when an addon never says', () => {
    const quiet = [{ addon_id: 'quiet', url: url('a'), title: '1080p' }, { addon_id: 'quiet', url: url('b'), title: '720p' }]
    expect(eligible(rankStreams(quiet, only))).toEqual([url('a'), url('b')])
    const mixed = [...quiet, { addon_id: 'clear', url: url('ready'), name: '[RD+]', title: '720p' }, { addon_id: 'clear', url: url('wait'), name: '[RD download]', title: '1080p' }, { addon_id: 'clear', url: url('unsaid'), title: '1080p' }]
    const rows = rankStreams(mixed, only)
    expect(eligible(rows)).toEqual([url('ready'), url('a'), url('b')])
    // Neither is a preference that hid it: one has to download, the other is a rule.
    expect(rows.find(row => row.stream.url === url('wait'))).toMatchObject({ start: 'download', hidden: false })
    expect(rows.find(row => row.stream.url === url('unsaid'))).toMatchObject({ start: 'unknown', hidden: true })
  })
  it('does not trust a bare service name, which some addons use for both', () => {
    expect(eligible(rankStreams([{ addon_id: 'a', url: url('bare'), name: 'Example [RD] 4K' }], only))).toEqual([])
  })
  it('keeps a typed marker strict, as it was saved', () => {
    const streams = [{ addon_id: 'a', url: url('marked'), name: 'READY 1080p' }, { addon_id: 'b', url: url('bolt'), name: '⚡ 1080p' }]
    const rows = rankStreams(streams, { ...only, cachedIndicator: 'ready' })
    expect(eligible(rows)).toEqual([url('marked')])
    expect(rows[1].hidden).toBe(true)
  })
})

describe('how long a choice waits for slower addons', () => {
  const wait = (stream: object, patch = {}, context = {}) => {
    const chosen = { ...settings, preferredResolution: 1080, ...patch }
    return patienceFor(rankStreams([{ url: 'https://test/a', ...stream }], chosen, context)[0], chosen, context)
  }
  it('does not wait once a ready source is everything that was asked for', () => {
    expect(wait({ name: '⚡', title: '1080p English' })).toBe(0)
    expect(wait({ name: '⚡', title: '1080p HEVC English' }, { language: 'en', codec: 'HEVC' })).toBe(0)
  })
  it.each([
    ['nothing says it is ready', { title: '1080p' }, {}, {}],
    ['another size was preferred', { name: '⚡', title: '720p' }, {}, {}],
    ['another addon was preferred', { name: '⚡', title: '1080p' }, { preferredAddon: 'other' }, {}],
    ['the season has used another release', { name: '⚡', title: '1080p' }, {}, { bingeGroup: 'last' }],
    ['the language is not known', { name: '⚡', title: '1080p' }, { language: 'en' }, {}],
    ['this kind failed lately', { name: '⚡', title: '1080p' }, {}, { reliability: () => -10 }],
  ])('waits a moment when %s', (_, stream, patch, context) => expect(wait(stream, patch, context)).toBe(4000))
  it.each([
    ['it has to download first', { name: '⏳', title: '1080p' }, {}],
    ['only ready ones are wanted and it does not say', { title: '1080p' }, { cachedMode: 'only' }],
    ['it is far smaller than asked for', { name: '⚡', title: '480p' }, {}],
    ['it is in another language', { name: '⚡', title: '1080p French' }, { language: 'en' }],
  ])('gives every addon its full time when %s', (_, stream, patch) => expect(wait(stream, patch)).toBe(12_000))
})
