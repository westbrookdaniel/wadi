import { describe, expect, it } from 'vitest'
import { chooseAudio, chooseSubtitle, describeAudioTracks, groupSubtitles, sourceKey, splitLanguages, subtitleTracks, type AudioChoice, type AudioTrack, type SubtitleTrack } from './tracks'

const track = (id: string, language: string, kind: SubtitleTrack['kind'] = 'full', from: string | null = 'Addon'): SubtitleTrack => ({ id, language, kind, from, url: `https://subs.example/${id}` })
const base = { failed: [] as string[], loading: false, current: null, enabled: true, preferred: null, audio: null as string | null }
const choose = (tracks: SubtitleTrack[], rest: Partial<Parameters<typeof chooseSubtitle>[0]>) => chooseSubtitle({ ...base, ...rest, tracks }).id

describe('chooseSubtitle', () => {
  const tracks = [track('en', 'eng'), track('es', 'spa'), track('fr', 'fre'), track('fr-2', 'fre')]

  it('follows its order: by hand, the title, the preference, then English for other audio', () => {
    const picked = { id: 'fr-2', language: 'fre' }, saved = { id: 'es', language: 'spa' }
    expect(choose(tracks, { picked, saved, preferred: 'eng', audio: 'eng' })).toBe('fr-2')
    expect(choose(tracks, { saved, preferred: 'fre', audio: 'jpn' })).toBe('es')
    expect(choose(tracks, { preferred: 'fr', audio: 'jpn' })).toBe('fr')
    expect(choose(tracks, { audio: 'jpn' })).toBe('en')
    expect(choose(tracks, { audio: 'eng' })).toBeNull()
  })
  it('moves on to the next wish for a saved language that is missing, but not for one picked by hand', () => {
    const german = { id: 'de', language: 'ger' }
    expect(choose(tracks, { saved: german, preferred: 'fre' })).toBe('fr')
    expect(choose(tracks, { saved: german, audio: 'jpn' })).toBe('en')
    expect(choose(tracks, { picked: german, preferred: 'fre', audio: 'jpn' })).toBeNull()
  })
  it('stays off, whoever turned it off', () => {
    const off = { id: null, language: null }
    expect(choose(tracks, { picked: off, preferred: 'fre', audio: 'jpn' })).toBeNull()
    expect(choose(tracks, { saved: off, audio: 'jpn' })).toBeNull()
    expect(choose(tracks, { enabled: false, preferred: 'fre', audio: 'jpn' })).toBeNull()
    expect(choose(tracks, { enabled: false, picked: { id: 'fr', language: 'fre' } })).toBe('fr')
  })
  it('does not turn on English when nothing says what the audio is', () => {
    expect(choose(tracks, { audio: 'und' })).toBeNull()
    expect(choose(tracks, { audio: '' })).toBeNull()
  })
  it('never takes signs or commentary for full subtitles, and prefers those without sound descriptions', () => {
    const special = [track('signs', 'eng', 'signs'), track('talk', 'eng', 'commentary'), track('sdh', 'eng', 'hearing')]
    expect(choose(special.slice(0, 2), { audio: 'jpn' })).toBeNull()
    expect(choose(special, { audio: 'jpn' })).toBe('sdh')
    expect(choose([...special, tracks[0]], { audio: 'jpn' })).toBe('en')
  })
  it('remembers wanting signs only, and shows nothing rather than everything', () => {
    const saved = { id: 'file-3', language: 'eng', kind: 'signs' as const }
    expect(choose([track('en', 'eng'), track('file-9', 'eng', 'signs', null)], { saved, audio: 'jpn' })).toBe('file-9')
    expect(choose(tracks, { saved, audio: 'jpn' })).toBeNull()
  })
  it('does not trust an id that belongs to another language in this file', () => {
    expect(choose([track('file-3', 'spa', 'full', null), track('file-4', 'eng', 'full', null)], { saved: { id: 'file-3', language: 'eng' } })).toBe('file-4')
  })
  it('does not trust an id that belongs to another kind in this file either', () => {
    const saved = { id: 'file-3', language: 'eng', kind: 'signs' as const }
    expect(choose([track('file-3', 'eng', 'full', null), track('file-4', 'eng', 'signs', null)], { saved })).toBe('file-4')
    // Saved before kinds were.
    expect(choose([track('file-3', 'eng', 'hearing', null), track('file-4', 'eng', 'full', null)], { saved: { id: 'file-3', language: 'eng' } })).toBe('file-3')
  })
  it('does not flip as addons answer', () => {
    const inFile = track('file-2', 'spa', 'full', null)
    expect(choose([inFile], { preferred: 'spa', loading: true })).toBe('file-2')
    expect(choose([track('new', 'spa'), inFile], { preferred: 'spa', current: 'file-2' })).toBe('file-2')
    // Something less wanted waits until everyone has answered, and so does a file someone picked before.
    expect(choose([track('file-1', 'eng', 'full', null)], { preferred: 'spa', audio: 'jpn', loading: true })).toBeNull()
    expect(choose([inFile], { saved: { id: 'addon-7', language: 'spa' }, loading: true })).toBeNull()
    expect(choose([inFile, track('addon-7', 'spa')], { saved: { id: 'addon-7', language: 'spa' } })).toBe('addon-7')
  })
  it('settles for another form of a language, but not for other writing', () => {
    expect(choose([track('pt', 'por')], { preferred: 'pob' })).toBe('pt')
    expect(choose([track('pt', 'por'), track('br', 'pob')], { preferred: 'pob' })).toBe('br')
    expect(choose([track('hant', 'zht')], { preferred: 'zhs' })).toBeNull()
  })
  it('tries the next file in the same language, and gives up after a few', () => {
    const many = Array.from({ length: 8 }, (_, index) => track(`en-${index}`, 'eng'))
    expect(choose(many, { audio: 'jpn', failed: ['en-0', 'en-1'] })).toBe('en-2')
    expect(chooseSubtitle({ ...base, tracks: many, audio: 'jpn', failed: many.slice(0, 4).map(item => item.id) })).toEqual({ id: null, missing: 'en' })
    expect(chooseSubtitle({ ...base, tracks, picked: { id: 'es', language: 'spa' }, failed: ['es'], audio: 'jpn' })).toEqual({ id: null, missing: 'spa' })
    expect(chooseSubtitle({ ...base, tracks: [track('x', 'und')], picked: { id: 'x', language: 'und' }, failed: ['x'] })).toEqual({ id: null, missing: 'und' })
  })
})

describe('chooseAudio', () => {
  const tracks: AudioTrack[] = [{ id: '1', label: 'Japanese', language: 'jpn' }, { id: '2', label: 'Commentary', language: 'eng' }, { id: '3', label: 'English', language: 'eng' }, { id: '4', label: 'English 5.1', language: 'eng' }]
  const none: AudioChoice = { id: null, source: null, language: null, kind: 'main' }
  it('uses an exact track only for the file it was picked in', () => {
    const choice: AudioChoice = { id: '1', source: 'a', language: 'eng', kind: 'main' }
    expect(chooseAudio(tracks, '1', choice, 'a')).toBe('1')
    expect(chooseAudio(tracks, '1', choice, 'b')).toBe('3')
    expect(chooseAudio(tracks, '1', { ...choice, source: null }, 'b')).toBe('3')
    // Before the file is open there is only the id to go by.
    expect(chooseAudio([], null, choice, 'a')).toBe('1')
    expect(chooseAudio([], null, choice, 'b')).toBeNull()
  })
  it('keeps the kind of track, and leaves a player that already has a good one alone', () => {
    expect(chooseAudio(tracks, '4', { ...none, language: 'en' }, 'b')).toBe('4')
    expect(chooseAudio(tracks, '1', { ...none, language: 'en', kind: 'commentary' }, 'b')).toBe('2')
    expect(chooseAudio(tracks.filter(item => item.id !== '2'), '1', { ...none, language: 'en', kind: 'commentary' }, 'b')).toBe('3')
  })
  it('leaves it to the player when there is no wish, or nothing fits', () => {
    expect(chooseAudio(tracks, '1', none, 'b')).toBeNull()
    expect(chooseAudio(tracks, '1', { ...none, language: 'fre' }, 'b')).toBeNull()
  })
})

it('lists every file once, with a name that says where it is from', () => {
  const list = subtitleTracks(
    [{ id: '4', label: 'Signs & Songs', language: 'eng', forced: false, text: true, url: 'http://127.0.0.1/4.vtt' }, { id: '5', label: 'Full subtitles, signs', language: 'eng', forced: false, text: true, url: 'http://127.0.0.1/5.vtt' }, { id: '6', label: '', language: 'ger', forced: false, text: false, url: null }],
    [{ id: '1', lang: 'eng', url: 'https://subs.example/a' }],
    [{ id: '1', lang: 'eng', url: 'https://subs.example/b', addon_id: 'x' }, { id: '2', lang: 'eng', url: 'https://subs.example/b', addon_id: 'y' }, { lang: 'English [SDH]', url: 'https://subs.example/c', addon_id: 'x' }, { id: '3', lang: 'eng', url: 'https://subs.example/d', addon_id: 'x' }, { id: '4', lang: 'hi', url: 'https://subs.example/e', addon_id: 'z' }, { lang: 'eng' }],
    id => ({ x: 'Harbour Subs' })[id])
  expect(new Set(list.map(item => item.id)).size).toBe(list.length)
  expect(list.map(item => item.id).join()).not.toContain('subs.example')
  const [english, hindi] = groupSubtitles(list)
  expect(english.tracks.map(item => item.name)).toEqual(['In this file', 'In this file, signs only', 'With this source', 'Harbour Subs', 'Harbour Subs, hard of hearing', 'Harbour Subs 2'])
  expect(hindi).toMatchObject({ name: 'Hindi', tracks: [{ name: 'Addon', kind: 'full' }] })
})
it('takes only web links, and keeps a link out of the id that is saved', () => {
  const list = subtitleTracks(undefined, [{ id: 'https://subs.example/a?token=secret', lang: 'eng', url: 'https://subs.example/a?token=secret' }, { id: 'x', lang: 'eng', url: '/api/account' }, { id: 'y', lang: 'eng', url: 'javascript:alert(1)' }], undefined, () => undefined)
  expect(list).toHaveLength(1); expect(list[0].id).toMatch(/^link-\w+$/)
})
it('puts the languages someone wants first, in their order, and leaves the rest sorted', () => {
  const groups = groupSubtitles(['spa', 'eng', 'ara', 'pob', 'por', 'und'].map(language => track(language, language)))
  const { first, rest } = splitLanguages(groups, ['pob', 'en-GB', 'en'])
  expect(first.map(group => group.name)).toEqual(['Brazilian Portuguese', 'Portuguese', 'English'])
  expect(rest.map(group => group.name)).toEqual(['Arabic', 'Spanish', 'Unknown language'])
})
it('says only what sets audio tracks apart', () => {
  const tracks: AudioTrack[] = [{ id: '1', label: 'eng', language: 'eng', channels: 6 }, { id: '2', label: 'x264 Stereo', language: 'eng' }, { id: '3', label: 'Cast commentary', language: 'eng', channels: 2 }, { id: '4', label: 'Audio 4', language: '' }, { id: '5', label: 'Audio 5', language: 'und' }, { id: '6', label: 'Original', language: 'jpn' }, { id: '7', label: 'Remastered', language: 'jpn' }]
  expect(describeAudioTracks(tracks).map(row => [row.language, row.detail].filter(Boolean).join(' / '))).toEqual(['English / 5.1', 'English / Stereo', 'English / Stereo, commentary', 'Unknown language', 'Unknown language 2', 'Japanese / Original', 'Japanese / Remastered'])
})
it('knows the same file under another link only when the source describes it', () => {
  const hints = { filename: 'film.mkv', videoSize: 1200 }
  expect(sourceKey({ url: 'https://a.example/1?token=x', behaviorHints: hints })).toBe(sourceKey({ url: 'https://b.example/2', behaviorHints: hints }))
  expect(sourceKey({ url: 'https://a.example/1' })).not.toBe(sourceKey({ url: 'https://a.example/2' }))
})
