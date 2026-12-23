import { describe, expect, it } from 'vitest'
import type { PlayableStream } from './types'
import { ownTitle, sourceFacts, tellApart } from './source-facts'

describe('the words for a source', () => {
  it.each([
    [{ title: 'Film 2024 2160p WEB-DL DV 18.2 GB' }, true, ['4K Dolby Vision', 'WEB-DL']],
    [{ title: 'Film 2024 2160p REMUX DV' }, false, ['Remux', 'Dolby Vision']],
    [{ title: 'Film 2024 1080p WEB-DL x265' }, true, ['1080p WEB-DL', 'HEVC']],
    [{ title: 'Film 2024 1080p WEB-DL x264' }, false, ['WEB-DL', null]],
    [{ title: 'Film 2024 2160p HDR10 HEVC' }, false, ['HDR10', 'HEVC']],
    [{ name: 'Example', url: 'https://example.invalid/a' }, false, ['Example', null]],
    [{ url: 'https://example.invalid/a' }, false, ['Source', null]],
  ])('%o', (stream, whole, expected) => {
    const { title, extra } = sourceFacts(stream, undefined, whole)
    expect([title, extra]).toEqual(expected)
  })
  it('gives small files in MB, and only two languages by name', () => {
    expect(sourceFacts({ title: 'Film 2024 1080p English French German Italian 700 MB' })).toMatchObject({ size: '700 MB', languages: 'English, French +2' })
  })
})

it.each([
  ['a file name', { title: 'Paper.Lanterns.First.Cut.DDP5.1.mkv' }, 'Paper Lanterns First Cut DDP5.1'],
  ['decoration and figures', { title: '🔥✨ [RD+] ✦ Paper Lanterns || First cut ✨\n👤 12 seeders 💾 4.1 GB\n🇬🇧' }, 'Paper Lanterns | First cut'],
  ['several lines', { title: 'Paper Lanterns\nDirector commentary\nThird line' }, 'Paper Lanterns · Director commentary'],
  ['only figures, then a name', { title: '💾 4.1 GB', name: 'Example\nCopy A' }, 'Copy A'],
  ['a plain title', { title: 'QA 1' }, 'QA 1'],
  ['nothing at all', { title: '🔥🔥🔥' }, null],
])('tidies %s', (_, stream, words) => expect(ownTitle(stream, 'Example')).toBe(words))

it('is not slowed down by an addon that sends far too much text', () => {
  const long = { title: '[+'.repeat(20_000) }, before = performance.now()
  expect(tellApart([long, { ...long }]).size).toBe(2)
  expect(sourceFacts({ title: 'Lantern '.repeat(10_000) }).title.length).toBeLessThanOrEqual(200)
  expect(performance.now() - before).toBeLessThan(1000)
})
it.each(['[⚡', '🔎 ', '🏷 ', '⚙🔍', '[a][a]\n'])('is not slowed down by %j again and again', part => {
  const text = part.repeat(2000), before = performance.now()
  for (let copy = 0; copy < 10; copy++) sourceFacts({ name: text, title: text, description: text, behaviorHints: { filename: text } })
  expect(performance.now() - before).toBeLessThan(500)
})

describe('sources as Comet writes them', () => {
  const comet = (file: string, group: string | null, site: string, quality = ''): PlayableStream => ({
    name: '[TB⚡] Comet 1080p', behaviorHints: { filename: `${file}.mkv` },
    description: `📄 ${file}\n📹 avc${quality || group ? `\n${[quality && `⭐ ${quality}`, group && `🏷️ ${group}`].filter(Boolean).join(' | ')}` : ''}\n👤 1 💾 1.2 GB 🔎 ${site}\n🇯🇵`,
  })
  const hints = (...streams: PlayableStream[]) => { const told = tellApart(streams); return streams.map(stream => told.get(stream)) }

  it('names the release by its group when nothing else is known, never by the show and its figures', () => {
    expect(sourceFacts(comet('Paper Lanterns S01E01 [1080p][Kestrel]', null, 'Torrentio|EXT'), 'Comet', false).title).toBe('Kestrel')
    expect(sourceFacts(comet('[Kestrel] Paper Lanterns - 01 (1080p) [A1B2C3D4]', null, 'Nyaa'), 'Comet', false).title).toBe('Kestrel')
    expect(sourceFacts(comet('Paper Lanterns S01E01 [1080p][Dual Audio]', null, 'Torrentio|EXT'), 'Comet', false).title).toBe('Paper Lanterns S01E01 [1080p][Dual Audio]')
  })
  it('adds where it is from only when the group is not enough, without the names in between', () => {
    expect(hints(comet('Paper Lanterns S01E01 1080p WEB h264-kestrel[Site to]', 'kestrel', 'Torrentio|EXT', 'WEB'), comet('Paper Lanterns S01E01 1080p WEB h264-kestrel', 'kestrel', 'StremThru', 'WEB'), comet('Paper Lanterns S01E01 1080p WEB h264-heron', 'heron', 'StremThru', 'WEB')))
      .toEqual(['EXT', 'kestrel, StremThru', 'heron'])
  })
  it('says what is already in your library, and does not number copies it can describe', () => {
    const copy = comet('Paper Lanterns S01E01 1080p WEB', null, 'DebridAccount|torbox', 'WEB')
    expect(hints(copy, { ...copy }, comet('Paper Lanterns S01E01 1080p WEB', null, 'Nyaa', 'WEB'))).toEqual(['In your library', 'In your library', 'Nyaa'])
  })
  it('says each name once', () => {
    const same = { title: 'Paper Lanterns S01E01 1080p WEB h264-kestrel\n⚙️ kestrel' }
    expect(hints(same, { ...same })).toEqual(['kestrel', 'kestrel'])
  })
  it('names the group on rows that say their resolution instead', () => {
    const rows = ['Kestrel', 'Heron'].map(group => comet(`Paper Lanterns S01E01 [1080p][${group}]`, null, 'EXT'))
    expect(hints(...rows)).toEqual([undefined, undefined])
    expect([...tellApart(rows, () => true).values()]).toEqual(['Kestrel', 'Heron'])
  })
})
