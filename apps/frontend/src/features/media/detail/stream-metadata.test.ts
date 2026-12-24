import { describe, expect, it } from 'vitest'
import { describeStream, parseStreamMetadata, pictureFacts } from './stream-metadata'
describe('stream metadata', () => {
  it('reads release filenames and preserves provenance', () => {
    const parsed=parseStreamMetadata({behaviorHints:{filename:'Example.Show.S02E03.2160p.WEB-DL.DV.HDR.DDP.5.1.H.265-GROUP.mkv'},description:'English • 4.5 GiB'})
    expect(parsed.resolution).toEqual({value:2160,source:'filename'})
    expect(parsed.codec.value).toBe('HEVC');expect(parsed.sourceQuality.value).toBe('WEB-DL')
    expect(parsed.hdr.value).toBe('Dolby Vision');expect(parsed.audio.value).toBe('EAC3')
    expect(parsed.episode.value).toEqual({season:2,episode:3})
    expect(parsed.languages.value).toEqual(['en']);expect(parsed.sizeBytes.value).toBe(4.5*1024**3)
  })
  it('prefers structured fields over conflicting text', () => {
    const parsed=parseStreamMetadata({resolution:720,codec:'AV1',behaviorHints:{videoSize:123,bingeGroup:'provider-720'},title:'1080p H264 8 GB'})
    expect(parsed.resolution).toEqual({value:720,source:'structured'})
    expect(parsed.codec.value).toBe('AV1');expect(parsed.sizeBytes.value).toBe(123)
    expect(parsed.bingeGroup.value).toBe('provider-720')
  })
  it('does not invent unknown quality, language, HDR, or size', () => {
    for(const input of [null,{}, {title:'It follows the cam operator, 2020'}, {description:'unlimited 10800 seeders, 0 MB'}]) {
      const parsed=parseStreamMetadata(input)
      expect(parsed.resolution.value).toBeNull();expect(parsed.languages.value).toBeNull()
      expect(parsed.hdr.value).toBeNull();expect(parsed.sizeBytes.value).toBeNull()
    }
  })
  it('tolerates malformed fields and recognizes episode ranges and decimal size units', () => {
    const parsed=parseStreamMetadata({behaviorHints:null,resolution:[],title:'Show S01E01E02 1080p BluRay x264 DTS-HD 7.1 French 2 GB'})
    expect(parsed.resolution.value).toBe(1080);expect(parsed.episode.value).toEqual({season:1,episode:1,lastEpisode:2})
    expect(parsed.sizeBytes.value).toBe(2e9);expect(parsed.languages.value).toEqual(['fr'])
  })
  it('uses filename before title and handles x-style episode identifiers', () => {
    const parsed=parseStreamMetadata({filename:'Show.3x04.720p.HDTV.mkv',title:'4K suggested',description:'Audio: en'})
    expect(parsed.resolution.value).toBe(720);expect(parsed.episode.value).toEqual({season:3,episode:4})
  })
})
it('recognizes joined audio-channel tags and shorthand episode ranges', () => {
  const parsed = parseStreamMetadata({ filename: 'Show.S01E02-04.1080p.WEB-DL.DDP5.1.H264.mkv' })
  expect(parsed.audioChannels.value).toBe('5.1')
  expect(parsed.episode.value).toEqual({ season: 1, episode: 2, lastEpisode: 4 })
  expect(parseStreamMetadata({ filename: 'Show.S01E04-02.mkv' }).episode.value).toEqual({ season: 1, episode: 4 })
})

it.each([
  ['Film 2160p DV', '4K Dolby Vision'], ['Film 1080p', '1080p'], ['Film 2160p HDR10', '4K HDR10'], ['Film', null],
])('describes "%s" briefly', (title, line) => expect(describeStream({ title })).toBe(line))

describe('what common addons write', () => {
  const read = (stream: object) => {
    const { audio, audioChannels, languages, sizeBytes } = parseStreamMetadata(stream)
    return [...Object.values(pictureFacts(stream)), audio.value, audioChannels.value, languages.value, sizeBytes.value]
  }
  it.each([
    ['a title with details below it', { name: '[RD+] Example\n4k DV | HDR', title: 'Paper.Lanterns.S01E02.2160p.WEB-DL.DDP5.1.Atmos.DV.H.265-GROUP.mkv\n👤 120 💾 5.1 GB ⚙️ ExampleSite\nMulti Audio / 🇬🇧 / 🇫🇷' },
      ['4K', 'Dolby Vision', 'WEB-DL', 'HEVC', 'Atmos', '5.1', ['en', 'fr'], 5.1e9]],
    ['emoji before each fact', { name: 'Example 1080p', description: '📂 Paper Lanterns S01E02\n🎥 BluRay REMUX 🎵 DTS-HD | 7.1\n📦 21.4 GiB 🌎 English · Japanese' },
      ['1080p', null, 'Remux', null, 'DTS-HD', '7.1', ['en', 'ja'], Math.round(21.4 * 1024 ** 3)]],
    ['a camera copy', { title: 'Paper Lanterns 2024 HDCAM x264 1.2GB' }, [null, null, 'Camera copy', 'H.264', null, null, null, 1.2e9]],
  ])('reads %s', (_, stream, facts) => expect(read(stream)).toEqual(facts))
  it('does not take facts from words in the title itself', () => {
    expect(read({ title: 'The Italian Web 2024 1080p' })).toEqual(['1080p', null, null, null, null, null, null, null])
    expect(parseStreamMetadata({ title: 'The French Remux S02E01 720p English' }).languages.value).toEqual(['en'])
  })
  it('does not take subtitles, sizes, speeds or ratings for sound', () => {
    expect(parseStreamMetadata({ description: 'English\n📝 French, German subs' }).languages.value).toEqual(['en'])
    expect(parseStreamMetadata({ description: '⭐ 7.1 💾 5.1 GB' }).audioChannels.value).toBeNull()
    expect(parseStreamMetadata({ description: '12 MB/s 3 GB' }).sizeBytes.value).toBe(3e9)
  })
  it('knows who released a file and where it was found', () => {
    const { releaseGroup, site } = parseStreamMetadata({ title: 'Paper.Lanterns.2024.1080p.WEB-DL.H264-GROUP.mkv\n👤 4 ⚙️ ExampleSite' })
    expect([releaseGroup.value, site.value]).toEqual(['GROUP', 'ExampleSite'])
    expect(parseStreamMetadata({ title: 'Paper.Lanterns.2024.1080p.WEB-DL.mkv' }).releaseGroup.value).toBeNull()
  })
  it.each([
    ['Paper Lanterns S01E01 [1080p][Kestrel]', 'Kestrel'], ['[Kestrel-Raws] Paper Lanterns - 01 (1080p) [A1B2C3D4]', 'Kestrel-Raws'], ['[字幕组] Paper Lanterns - 01', '字幕组'],
    // The title, a site, or something about the file.
    ['[Paper Lanterns] S01E01', null], ['[Paper Lanterns] 2024', null], ['[Site to] Paper Lanterns S01E01', null], ['[ABCDEFAB] Paper Lanterns - 01', null], ['Paper Lanterns S01E01 1080p WEB H264 [Site]', null],
    ...['BluRay', 'REMUX', 'DTS', 'Dub', 'MultiSubs', 'DualAudio', 'CHS', 'ITA', 'AMZN', 'v2', 'eztv', 'DEADBEEF', 'A Quiet Harbour'].map(tag => [`Paper Lanterns S01E01 [1080p][${tag}]`, null]),
  ])('reads the group in %s as %s', (filename, group) => expect(parseStreamMetadata({ behaviorHints: { filename: `${filename}.mkv` } }).releaseGroup.value).toBe(group))
  // In the format of each addon's public source code.
  it.each([
    ['StremThru', { description: '💿 WEB\n🏷️ Extended ⚙️ kestrel 🔍 Nyaa\n📄 Paper Lanterns S01E01.mkv' }, 'kestrel', 'Nyaa'],
    ['StremThru without a group', { description: '💿 WEB\n🏷️ Collector 🔗 Nyaa' }, null, 'Nyaa'],
    ['MediaFusion', { name: 'MediaFusion 🔗 1080p', description: '🔗 Direct Stream\n🔗 Prowlarr | 🏷️ kestrel | 🧑‍💻 Someone' }, 'kestrel', 'Prowlarr'],
    ['MediaFusion, only its name', { name: '[🔗] MediaFusion 1080p', description: 'WEB-DL' }, null, null],
    ['AIOStreams', { description: '🎥 WEB 🏷 kestrel 📡 NF\n📦 1 GB 🔍 Nyaa' }, 'kestrel', 'Nyaa'],
    ['Jackettio', { title: 'Paper Lanterns S01E01\n💾1 GB 👥3 ⚙️example 🇬🇧' }, null, 'example'],
    ['Comet, over a tag in the file name', { description: '🏷️ kestrel • heron\n👤 1 🔎 Comet|Jackett|Nyaa', behaviorHints: { filename: 'Paper Lanterns S01E01 [1080p][Heron].mkv' } }, 'kestrel', 'Nyaa'],
    ['a label that is not a group', { description: '🏷️ WEB-DL' }, null, null],
  ])('reads the labels of %s', (_, stream, group, from) => {
    const { releaseGroup, site } = parseStreamMetadata(stream)
    expect([releaseGroup.value, site.value]).toEqual([group, from])
  })
  it('reads which subtitles a source says it has', () => {
    const read = (description: string) => { const { subtitleLanguages, severalSubtitles } = parseStreamMetadata({ description }); return severalSubtitles ? [...subtitleLanguages, 'several'] : subtitleLanguages }
    expect(read('English\n💬 French, German')).toEqual(['fr', 'de'])
    expect(read('🔊 🇬🇧 📝 🇫🇷 🇪🇸').sort()).toEqual(['es', 'fr'])
    expect(read('Film 2024 1080p Eng.Subs')).toEqual(['en'])
    expect(read('Film 2024 1080p Eng Sub Hindi Dubbed')).toEqual(['en'])
    expect(read('Film 2024 1080p Hindi [Subs: English, Tamil] 2 GB')).toEqual(['en', 'ta'])
    expect(read('Film 2024 1080p Hindi ESubs')).toEqual(['en'])
    expect(read('Film 2024 VOSTFR 1080p')).toEqual(['fr'])
    expect(read('Show S01E02 1080p Multi-Subs')).toEqual(['several'])
    expect(read('Show S01E02 1080p English')).toEqual([])
  })
  it.each([
    ['Film 2024 Subtitles: English, French, Audio: Hindi, Telugu', ['en', 'fr']], ['💬 🇬🇧 🔊 🇫🇷', ['en']], ['📝 English 🗣 Hindi, Tamil', ['en']],
    ['Film 2024 1080p Eng Sub (French Dub)', ['en']], ['Film 2024 No English Subs', []], ['Film 2024 1080p Korean Eng Hard Sub', []], ['Sub Zero 2024 1080p Dual', []],
  ])('does not take sound, or what is part of the picture, for subtitles in %s', (description, languages) => {
    expect(parseStreamMetadata({ description })).toMatchObject({ subtitleLanguages: languages, severalSubtitles: false, severalLanguages: false })
  })
  it('knows that VOSTFR is not French to listen to', () => {
    const read = (title: string) => { const { languages, spokenLanguages } = parseStreamMetadata({ title }); return [languages.value, spokenLanguages] }
    expect(read('Film.2024.VOSTFR.1080p')).toEqual([['fr'], null])
    expect(read('Film.2024.MULTi.VFF.VOSTFR.1080p')).toEqual([['fr'], ['fr']])
    expect(read('Film.2024.English.1080p')).toEqual([['en'], ['en']])
  })
  it('reads the longest text quickly whatever is in it', () => {
    const started = performance.now()
    for (const part of [' ', '.-', 'sub(', 'sub: ', 'no ', 'eng ', 'eng soft ', 'multi ', '💬', 'a']) parseStreamMetadata({ title: `eng${part.repeat(2000)}` })
    expect(performance.now() - started).toBeLessThan(500)
  })
})
