import { deflateSync } from 'node:zlib'
import { afterEach, expect, it, vi } from 'vitest'
import type { SubtitleCue } from './subtitle-utils'
import { openFile } from './web-source'
import { FileSubtitles } from './web-subtitles'

afterEach(() => vi.unstubAllGlobals())

// Files are made here, a few hundred bytes each. scripts/player-smoke/web-formats.mjs plays real ones.
const bytes = (...values: Array<number | string | Uint8Array>) => new Uint8Array(Buffer.concat(values.map(value => typeof value === 'number' ? Uint8Array.of(value) : typeof value === 'string' ? Buffer.from(value) : value)))
const uint = (value: number) => { const out: number[] = []; do { out.unshift(value % 256); value = Math.floor(value / 256) } while (value); return bytes(...out) }
const long = (size: number, length = 4) => bytes(...Array.from({ length }, (_, index) => Math.floor(size / 256 ** (length - 1 - index)) % 256 | (index ? 0 : 1 << 8 - length)))
const make = (id: number, ...inside: Array<number | string | Uint8Array>) => { const body = bytes(...inside); return bytes(uint(id), long(body.length), body) }
const open = (id: number, ...inside: Uint8Array[]) => bytes(uint(id), 0x01, 255, 255, 255, 255, 255, 255, 255, ...inside)

type Options = { name?: string; language?: string; tag?: string; forced?: boolean; hearing?: boolean; commentary?: boolean; type?: number; encodings?: Uint8Array }
const track = (key: number, codec: string, { name, language, tag, forced, hearing, commentary, type = 17, encodings }: Options = {}) => make(0xae, make(0xd7, key), make(0x83, type), make(0x86, codec),
  ...name ? [make(0x536e, name)] : [], ...language ? [make(0x22b59c, language)] : [], ...tag ? [make(0x22b59d, tag)] : [], ...forced ? [make(0x55aa, 1)] : [], ...hearing ? [make(0x55ab, 1)] : [], ...commentary ? [make(0x55af, 1)] : [], ...encodings ? [encodings] : [])
const encoding = (method: number, settings?: Uint8Array, scope = 1) => make(0x6d80, make(0x6240, make(0x5031, 0), make(0x5032, scope), make(0x5033, 0), make(0x5034, make(0x4254, method), ...settings ? [make(0x4255, settings)] : [])))
const block = (key: number, relative: number, data: string | Uint8Array, id = 0xa3) => make(id, 0x80 | key, relative >> 8 & 255, relative & 255, id === 0xa3 ? 0x80 : 0, data)
const line = (key: number, relative: number, length: number, data: string | Uint8Array) => make(0xa0, block(key, relative, data, 0xa1), make(0x9b, uint(length)))
const cluster = (ticks: number, ...inside: Uint8Array[]) => make(0x1f43b675, make(0xe7, uint(ticks)), ...inside)
const picture = (relative: number, size = 3000) => block(1, relative, new Uint8Array(size).map((_, index) => index * 31))
const front = (...tracks: Uint8Array[]) => bytes(make(0x1a45dfa3, make(0x4282, 'matroska')), open(0x18538067), make(0x1549a966, make(0x2ad7b1, uint(1e6))), make(0x1654ae6b, track(1, 'V_MPEG4/ISO/AVC', { type: 1 }), ...tracks))
const plain = track(2, 'S_TEXT/UTF8')

const pass = (file: FileSubtitles, data: Uint8Array, piece = data.length, from = 0, to = data.length) => { for (let at = from; at < to; at += piece) file.pass(at, data.subarray(at, Math.min(to, at + piece))) }
const load = (data: Uint8Array, piece?: number) => { const file = new FileSubtitles(); pass(file, data, piece); return file }
/** Updates come a fifth of a second apart. */
const settle = () => new Promise(resolve => setTimeout(resolve, 230))
async function read(file: FileSubtitles, index = 0) {
  let stop = () => {}
  const cues = await new Promise<SubtitleCue[]>(resolve => { stop = file.tracks.filter(item => item.watch)[index].watch!(resolve) })
  stop()
  return cues
}
const words = async (file: FileSubtitles, index?: number) => (await read(file, index)).map(cue => cue.text)

it('lists the tracks as the desktop service does, with pictures that cannot be shown', () => {
  const file = load(front(track(2, 'S_TEXT/ASS', { name: 'Signs & Songs' }), track(5, 'S_TEXT/UTF8', { name: 'Full', language: 'por', tag: 'pt-BR' }), track(6, 'S_TEXT/WEBVTT', { language: 'fre', forced: true, hearing: true }), track(7, 'S_HDMV/PGS', { language: 'ger' }),
    track(8, 'S_TEXT/UTF8', { name: 'Crew', commentary: true }), track(9, 'S_TEXT/USF'), track(10, 'A_AAC', { type: 2 }), track(11, 'S_TEXT/UTF8', { encodings: encoding(1) })))
  const list = file.tracks
  expect(list).toMatchObject([
    { id: '1', label: 'Signs & Songs', language: 'eng', forced: false, text: true }, { id: '2', label: 'Full', language: 'pt-BR' }, { id: '3', label: 'fre', forced: true, hearing: true },
    { id: '4', language: 'ger', text: false, url: null }, { id: '5', label: 'Crew (commentary)' },
  ])
  expect(new Set(list.map(item => item.url)).size).toBe(5); expect(list[3].watch).toBeUndefined()
})

it('reads every way a line can be written, whatever pieces the file comes in', async () => {
  const stripped = bytes('Al'), data = bytes(front(plain, track(3, 'S_TEXT/ASS'), track(4, 'D_WEBVTT/SUBTITLES'), track(5, 'S_TEXT/UTF8', { encodings: encoding(0) }), track(6, 'S_TEXT/UTF8', { encodings: encoding(3, stripped) }), track(7, 'S_TEXT/UTF8', { encodings: encoding(0, undefined, 2) })),
    cluster(1000, picture(0), line(2, 500, 1500, '<i>One</i>\r\ntwo &amp; three\0'), block(2, 4000, 'Short'), line(3, 0, 900, '7,0,Default,,0,0,0,,{\\an8}Well, yes\\Nand no'), line(3, 0, 900, '8,0,Sign,,0,0,0,,{\\p1}m 0 0 l 9 9'), line(4, -200, 700, 'id\nline:90%\n<v Ann>Hi')),
    // Length left open, as live recordings do.
    open(0x1f43b675, make(0xe7, uint(70_000)), picture(0), line(5, 0, 1000, deflateSync('Squeezed')), line(6, 0, 1000, 'most')), cluster(80_000, line(7, 0, 1000, 'As it is'), picture(5)), make(0x1c53bb6b, new Uint8Array(40)))
  for (const piece of [1, 7, 4096, data.length]) {
    const file = load(data, piece)
    expect(await read(file)).toEqual([{ start: 1.5, end: 3, text: 'One\ntwo & three' }, { start: 5, end: 10, text: 'Short' }])
    expect(await read(file, 1)).toEqual([{ start: 1, end: 1.9, text: 'Well, yes\nand no' }])
    expect(await read(file, 2)).toEqual([{ start: .8, end: 1.5, text: 'Hi' }])
    expect(await words(file, 3)).toEqual(['Squeezed']); expect(await words(file, 4)).toEqual(['Almost']); expect(await read(file, 5)).toEqual([{ start: 80, end: 81, text: 'As it is' }])
  }
})

it('takes off what the player takes off the clock', async () => {
  const file = load(bytes(front(plain), cluster(60_000, line(2, 0, 1000, 'A'))))
  let cues: SubtitleCue[] = []
  file.shift = 58
  file.tracks[0].watch!(next => { cues = next }); await settle()
  expect(cues).toEqual([{ start: 2, end: 3, text: 'A' }])
})

it('finds its place after a jump, and joins what comes later without losing or repeating a line', async () => {
  const start = front(plain), clusters = Array.from({ length: 6 }, (_, index) => cluster(index * 1000, picture(0), line(2, 100, 500, `a${index}`), picture(200), line(2, 600, 300, `b${index}`)))
  const data = bytes(start, ...clusters), where = (index: number) => start.length + clusters.slice(0, index).reduce((sum, item) => sum + item.length, 0)
  const file = new FileSubtitles(), middle = where(3) + 3400
  pass(file, data, 900, 0, where(1) + 50)
  // Jumps into the middle of a cluster, then reads from before it up to there.
  pass(file, data, 900, middle)
  expect(await words(file)).toEqual(['a0', 'b0', 'a4', 'b4', 'a5', 'b5'])
  pass(file, data, 900, where(1) + 50, middle)
  expect(await words(file)).toEqual(['a0', 'b0', 'a1', 'b1', 'a2', 'b2', 'a3', 'b3', 'a4', 'b4', 'a5', 'b5'])
  pass(file, data, 1100); expect(await words(file)).toHaveLength(12)
})

it('finds every line in the end, in whatever order the parts of a file come', () => {
  let seed = 7; const random = (below: number) => { seed = Math.imul(seed, 1103515245) + 12345 | 0; return (seed >>> 8) % below }
  const start = front(plain), data = bytes(start, ...Array.from({ length: 8 }, (_, index) => cluster(index * 1000, picture(0, 900), line(2, 100, 500, `a${index}`), picture(200, 700), line(2, 600, 300, `b${index}`), picture(300, 300), block(2, 700, `c${index}`))))
  for (let round = 0; round < 60; round++) {
    const file = new FileSubtitles(), here = new Uint8Array(data.length)
    // Stops where a part begins that is here already, as the player's own reading does.
    const fetched = (from: number, most: number) => { let to = from; while (to < data.length && !here[to] && to - from < most) to++; pass(file, data, 1 + random(1500), from, to); here.fill(1, from, to) }
    fetched(0, start.length + random(3000))
    for (let jump = 0; jump < 6; jump++) fetched(random(data.length), 500 + random(9000))
    for (;;) {
      const holes = [...here.keys()].filter(at => !here[at] && here[at - 1])
      if (!holes.length) break
      fetched(holes[random(holes.length)], 200 + random(20_000))
    }
    expect((file as unknown as { known: Map<number, { lines: Map<number, unknown> }> }).known.get(2)!.lines.size, `round ${round}`).toBe(24)
  }
})

it('finds out from the index what is still on from before a jump, and reads only that', async () => {
  const start = front(plain, track(3, 'S_TEXT/UTF8')), first = bytes(picture(0), line(2, 100, 9000, 'Still here'), line(2, 200, 300, 'Gone'), line(3, 100, 9000, 'Other track'))
  const early = cluster(1000, first), late = cluster(8000, picture(0), line(2, 900, 500, 'Next'))
  const offset = (text: string) => { const at = new TextDecoder('latin1').decode(early).indexOf(text); return early.lastIndexOf(0xa0, at) - 8 }
  const point = (ticks: number, key: number, text: string, length: number) => make(0xbb, make(0xb3, uint(ticks)), make(0xb7, make(0xf7, key), make(0xf1, uint(start.length - segment)), make(0xf0, uint(offset(text))), make(0xb2, uint(length))))
  const segment = make(0x1a45dfa3, make(0x4282, 'matroska')).length + 12
  const index = make(0x1c53bb6b, point(1100, 2, 'Still here', 9000), point(1100, 3, 'Other track', 9000), point(1200, 2, 'Gone', 300))
  const data = bytes(start, early, late, index), file = new FileSubtitles()
  // The index is asked for by itself, with some of what lies before it.
  pass(file, data, 500, 0, start.length); pass(file, data, 100, data.length - index.length - 700); pass(file, data, 500, start.length + early.length, data.length - index.length)
  expect(file.before(8.5)).toEqual([])
  let cues: SubtitleCue[] = []
  const stop = file.tracks[0].watch!(next => { cues = next }); await settle()
  const marks = file.before(8.5); expect(marks).toHaveLength(1)
  file.recall(marks[0], data.slice(marks[0].at, marks[0].at + 200)); await settle()
  expect(cues).toEqual([{ start: 1.1, end: 10.1, text: 'Still here' }, { start: 8.9, end: 9.4, text: 'Next' }])
  expect(file.before(8.5)).toEqual([]); expect(file.before(60)).toEqual([]); stop()
  // Read again in full, it is still one line.
  pass(file, data); expect(await words(file)).toEqual(['Still here', 'Gone', 'Next'])
})

it('asks the provider for a few kilobytes only, and not at all once someone has jumped again', async () => {
  const sound = track(1, 'A_PCM/INT/LIT', { type: 2, encodings: make(0xe1, make(0xb5, new Uint8Array([0x45, 0xfa, 0, 0])), make(0x9f, 1), make(0x6264, 16)) })
  const start = bytes(make(0x1a45dfa3, make(0x4282, 'matroska')), open(0x18538067), make(0x1549a966, make(0x2ad7b1, uint(1e6))), make(0x1654ae6b, sound, plain)), segment = make(0x1a45dfa3, make(0x4282, 'matroska')).length + 12
  const early = cluster(1000, picture(0), line(2, 100, 9000, 'Still here')), inside = new TextDecoder('latin1').decode(early).indexOf('Still here')
  const index = make(0x1c53bb6b, make(0xbb, make(0xb3, uint(1100)), make(0xb7, make(0xf7, 2), make(0xf1, uint(start.length - segment)), make(0xf0, uint(early.lastIndexOf(0xa0, inside) - 8)), make(0xb2, uint(9000)))))
  const data = bytes(start, early, cluster(8000, picture(0), new Uint8Array([0xec, 0x10, 0x01, 0, 0]), new Uint8Array(2 ** 16)), index), asked: string[] = []
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => {
    // Another film that keeps its connection.
    if (url.includes('busy')) return new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)))
    const range = new Headers(init.headers).get('Range')!, [from, to] = range.slice(6).split('-').map(Number); asked.push(range)
    return Promise.resolve(new Response(data.slice(from, to ? to + 1 : undefined), { status: 206, headers: { 'Content-Range': `bytes ${from}-${to || data.length - 1}/${data.length}` } }))
  }))
  const stop = new AbortController(), options = { reachable: true, signal: stop.signal, onReconnecting: () => {} }
  const film = await openFile('https://example.test/film.mkv', options); if (typeof film === 'string') throw new Error(film)
  const subtitles = film.subtitles!; pass(subtitles, data, 5000, data.length - index.length)
  // As if the part with the line in it had not come by.
  for (const { lines } of (subtitles as unknown as { known: Map<number, { lines: Map<number, unknown>; waiting: unknown[] }> }).known.values()) lines.clear()
  let cues: SubtitleCue[] = []
  subtitles.tracks[0].watch!(next => { cues = next }); await settle()
  const others = new AbortController()
  for (const name of ['one', 'two']) openFile(`https://example.test/busy-${name}.mkv`, { ...options, signal: others.signal }).catch(() => {})
  await new Promise(resolve => setTimeout(resolve, 200)); asked.length = 0
  const stale = film.recall(8.5).catch((error: unknown) => error); film.leave()
  others.abort(); expect(await stale).toBeInstanceOf(Error); expect(asked).toEqual([])
  await film.recall(8.5); expect(asked).toHaveLength(1)
  const [from, to] = asked[0].slice(6).split('-').map(Number); expect(to - from).toBe(4095)
  await vi.waitFor(() => expect(cues.map(cue => cue.text)).toContain('Still here')); stop.abort()
})

it('shows lines as they arrive, tells a viewer who comes later everything, and stops when nobody looks', async () => {
  const start = front(plain, track(3, 'S_TEXT/UTF8')), one = cluster(0, line(2, 0, 500, 'One'), line(3, 0, 500, 'Eins')), two = cluster(1000, line(2, 0, 500, 'Two'), line(3, 0, 500, 'Zwei')), data = bytes(start, one, two)
  const file = new FileSubtitles(), seen = vi.fn(), split = start.length + one.length
  pass(file, data, split, 0, split)
  const [english, german] = file.tracks, stop = english.watch!(seen); await settle()
  expect(seen).toHaveBeenLastCalledWith([expect.objectContaining({ text: 'One' })])
  const [[[same]]] = seen.mock.calls
  pass(file, data, data.length, split); await vi.waitFor(() => expect(seen).toHaveBeenLastCalledWith([same, expect.objectContaining({ text: 'Two' })]))
  // The same object, so that a system player can keep what it has.
  expect(seen.mock.lastCall![0][0]).toBe(same)
  stop(); const calls = seen.mock.calls.length
  pass(file, bytes(data, cluster(2000, line(2, 0, 500, 'Three'))), 5000, data.length); await settle(); expect(seen).toHaveBeenCalledTimes(calls)
  const other = vi.fn(); german.watch!(other)(); german.watch!(other); await settle()
  expect(other.mock.lastCall![0].map((cue: SubtitleCue) => cue.text)).toEqual(['Eins', 'Zwei'])
})

it('goes on at the next cluster after damage', async () => {
  const start = front(plain), junk = new Uint8Array(5000).map((_, index) => index * 7919 >> 3), good = cluster(5000, line(2, 0, 500, 'After'))
  expect(await words(load(bytes(start, cluster(0, line(2, 0, 500, 'Before')), junk, good), 333))).toEqual(['Before', 'After'])
  // A length that reaches past its cluster, and compressed data that is not.
  const broken = cluster(0, line(2, 0, 500, 'Before')); broken.set([0x9b, 0x1f, 255, 255, 255], broken.length - 7)
  expect(await words(load(bytes(start, broken, good)))).toEqual(['After'])
  const packed = load(bytes(front(track(2, 'S_TEXT/UTF8', { encodings: encoding(0) })), cluster(0, line(2, 0, 500, 'not deflated'), line(2, 9, 500, deflateSync('fine')), line(2, 10, 500, deflateSync(new Uint8Array(3e6).fill(65))))))
  await vi.waitFor(async () => expect(await words(packed)).toEqual(['fine']))
})

it('is quick with bytes made to do harm, and follows only so many places', () => {
  let state = 1
  const noise = new Uint8Array(2 ** 20).map(() => (state = Math.imul(state, 1103515245) + 12345) >>> 16)
  const started = performance.now()
  for (const byte of [0x1f, 0xff, 0x00, 0xa3, 0x1a]) load(new Uint8Array(2 ** 20).fill(byte), 65536)
  load(noise, 65536); load(bytes(front(plain), noise), 65536)
  const spots = new FileSubtitles(); for (let jump = 0; jump < 500; jump++) spots.pass(jump * 1e6, noise.subarray(jump * 1000, jump * 1000 + 2000))
  expect(performance.now() - started).toBeLessThan(3000)
  expect((spots as unknown as { places: unknown[] }).places.length).toBeLessThanOrEqual(32)
})

it('holds only so much of a file that never ends, and lets the longest track pay for it', async () => {
  const file = load(front(...Array.from({ length: 40 }, (_, index) => track(index + 2, 'S_TEXT/ASS')))), rows = Array.from({ length: 1000 }, (_, index) => line(2, index, 500, `1,0,A,,0,0,0,,${'{\\k1}x'.repeat(400)}`))
  const flood = cluster(0, ...rows), quiet = cluster(1000, line(3, 0, 500, '1,0,A,,0,0,0,,Dialogue'))
  let at = 1e6; const add = (data: Uint8Array) => { file.pass(at, data); at += data.length }
  add(quiet); for (let index = 0; index < 20; index++) add(flood)
  const { held, known } = file as unknown as { held: number; known: Map<number, { lines: Map<number, unknown> }> }
  expect(held).toBeLessThanOrEqual(32 * 2 ** 20); expect(known.get(2)!.lines.size).toBeLessThan(20_000)
  expect(await words(file, 1)).toEqual(['Dialogue'])
})

it('counts what compressed lines grow to', async () => {
  const file = load(front(track(2, 'S_TEXT/UTF8', { encodings: encoding(0) }))), much = deflateSync('A'.repeat(60_000))
  file.pass(1e6, cluster(0, ...Array.from({ length: 1000 }, (_, index) => line(2, index, 500, much))))
  let cues: SubtitleCue[] = []
  const stop = file.tracks[0].watch!(next => { cues = next })
  await vi.waitFor(() => expect((file as unknown as { known: Map<number, { waiting: unknown[] }> }).known.get(2)!.waiting).toHaveLength(0), { timeout: 10_000 }); await settle(); stop()
  // Each keeps hold of all 60,000 letters.
  expect(cues.length).toBeGreaterThan(100); expect(cues.length).toBeLessThanOrEqual(32 * 2 ** 20 / 120_000)
  expect((file as unknown as { held: number }).held).toBeLessThanOrEqual(32 * 2 ** 20)
})

it('takes no longer for each line when there are far too many', () => {
  const file = load(front(plain)), flood = cluster(0, new Uint8Array(Buffer.concat(Array.from({ length: 20_000 }, () => line(2, 0, 500, 'x')))))
  const started = performance.now()
  for (let index = 0; index < 20; index++) file.pass(1e6 + index * flood.length, flood)
  expect(performance.now() - started).toBeLessThan(2000)
})

it('keeps nothing of a file without lines to read', () => {
  const file = load(bytes(front(track(2, 'S_HDMV/PGS')), cluster(0, picture(0)))); file.pass(1e6, new Uint8Array(1000))
  expect(file.tracks).toHaveLength(1); expect((file as unknown as { places: unknown[] }).places).toEqual([])
})

it('looks through a long index quickly', () => {
  const point = (ticks: number) => make(0xbb, make(0xb3, uint(ticks)), make(0xb7, make(0xf7, 2), make(0xf1, uint(ticks * 900)), make(0xf0, 9), make(0xb2, uint(3000))))
  const film = load(bytes(front(plain), make(0x1c53bb6b, Buffer.concat(Array.from({ length: 10_000 }, (_, index) => point(index * 120))))))
  film.tracks[0].watch!(() => {})
  const started = performance.now(); expect(film.before(1100)).toHaveLength(3); expect(performance.now() - started).toBeLessThan(200)
  // One that puts everything at the same time, with as many lines to compare it to.
  const harmful = load(bytes(front(plain), make(0x1c53bb6b, Buffer.concat(Array.from({ length: 20_000 }, () => point(100))))))
  harmful.pass(5e6, cluster(0, ...Array.from({ length: 20_000 }, () => line(2, 0, 500, 'x')))); harmful.tracks[0].watch!(() => {})
  const again = performance.now(); harmful.before(1); expect(performance.now() - again).toBeLessThan(400)
})

it('shows words only, however they are dressed up', async () => {
  const file = load(bytes(front(plain), cluster(0, line(2, 0, 500, '<img src=x onerror=alert(1)>Hi <script>there</script>'))))
  expect(await words(file)).toEqual(['Hi there'])
})
