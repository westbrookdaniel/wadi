import { describe, expect, it } from 'vitest'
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
