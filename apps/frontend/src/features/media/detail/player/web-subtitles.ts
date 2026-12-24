import type { PlayerState } from './state'
import { mostCues, spokenText, type SubtitleCue } from './subtitle-utils'

/*
 * Subtitles inside a Matroska or WebM file. Their lines lie between the picture and the sound, so they are picked out of the bytes
 * the player fetches anyway. Nothing here asks for any part of the file.
 */

/** Names for the parts of a file, from the Matroska specification. */
const ID = {
  Header: 0x1a45dfa3, Segment: 0x18538067, SeekHead: 0x114d9b74, Info: 0x1549a966, Tracks: 0x1654ae6b, Cluster: 0x1f43b675, Cues: 0x1c53bb6b,
  Attachments: 0x1941a469, Chapters: 0x1043a770, Tags: 0x1254c367, Void: 0xec, Checksum: 0xbf,
  Timestamp: 0xe7, SimpleBlock: 0xa3, BlockGroup: 0xa0, Block: 0xa1, BlockDuration: 0x9b,
  TimestampScale: 0x2ad7b1,
  Track: 0xae, Number: 0xd7, Type: 0x83, Forced: 0x55aa, Hearing: 0x55ab, Commentary: 0x55af, Name: 0x536e, Language: 0x22b59c, LanguageTag: 0x22b59d, Codec: 0x86, DefaultDuration: 0x23e383,
  CuePoint: 0xbb, CueTime: 0xb3, CuePositions: 0xb7, CueTrack: 0xf7, CueCluster: 0xf1, CueInside: 0xf0, CueLength: 0xb2,
  Encodings: 0x6d80, Encoding: 0x6240, Scope: 0x5032, Encryption: 0x5033, Compression: 0x5034, Method: 0x4254, Settings: 0x4255,
}
/** Everything else that may lie beside a block. Anything not named here means the place in the file is lost. */
const passed = new Set([ID.Header, ID.SeekHead, ID.Attachments, ID.Chapters, ID.Tags, ID.Void, ID.Checksum, 0x5854, 0xa7, 0xab, 0xaf, 0xa2, 0xa4, 0xc8, 0x8e, 0xfa, 0xfb, 0xfd, 0x75a1, 0x75a2])
/** Where reading can begin partway through a file, and what each can begin with itself. The index is often fetched on its own. */
const landmarks = new Map([[ID.Cluster, [ID.Timestamp, ID.Checksum, ID.Void, 0xa7, 0xab]], [ID.Cues, [ID.CuePoint, ID.Checksum, ID.Void]], [ID.Tracks, [ID.Track, ID.Checksum, ID.Void]]])

// Far above any real file, which may be broken or made to do harm.
const largestHeader = 4 * 2 ** 20, largestLine = 2 ** 16, mostTracks = 256
/** Bytes held for all tracks together, counting what the browser needs for each line as well. */
const mostHeld = 32 * 2 ** 20, lineCost = 200
/** Places in the file where reading may carry on, gaps before a first landmark, and the bytes in one of those. */
const mostPlaces = 32, largestGap = 2 ** 19
/** Milliseconds of work at a time, and between two updates of what is shown. */
const WORK = 4, REST = 200
/** For lines that do not say how long they last, in seconds. */
const USUAL_LENGTH = 5
/** How long before a jump a line may have begun to be looked up, in seconds, how many of those, and how many bytes to ask for. */
const LOOK_BACK = 120, mostRecalled = 3, mostListed = 64
export const RECALL_BYTES = 4096

type Line = { start: number; end: number; /** Null once it has been read. */ data: Uint8Array | null; cue: SubtitleCue | null; /** What it adds to `held`. */ weight: number }
/** What went by before the first landmark after a jump. It belongs to one that began earlier, and that may still come. */
type Gap = { from: number; to: number; chunks: Uint8Array[] }
/** A line the file's index tells of. */
export type Mark = { track: Track; key: number; ticks: number; at: number }
type Track = {
  index: number
  label: string
  language: string
  forced: boolean
  hearing: boolean
  /** How its lines are written. Null for pictures. */
  form: 'plain' | 'styled' | 'titled' | null
  /** What was taken off the front of every line, or that they are compressed. */
  packed: Uint8Array | 'zlib' | null
  /** Seconds. */
  usual: number
  /** By where each is in the file, because the same part can be fetched twice. */
  lines: Map<number, Line>
  held: number
  waiting: Line[]
  viewers: Set<(cues: SubtitleCue[]) => void>
  changed: boolean
  busy: boolean
}

/** The bytes in a length or a name, which its first byte tells. More than 8 is not valid. */
const lengthOf = (first: number) => Math.clz32(first) - 23
function number(bytes: Uint8Array, from: number, to: number) {
  let value = 0
  for (let at = from; at < to; at++) value = value * 256 + bytes[at]
  return value
}
/** A length without the bit that says how many bytes it takes. Infinity when it is left open. */
function size(bytes: Uint8Array, at: number, length: number) {
  const first = bytes[at] & (1 << 8 - length) - 1
  let open = first === (1 << 8 - length) - 1, value = first
  for (let index = 1; index < length; index++) { value = value * 256 + bytes[at + index]; open &&= bytes[at + index] === 0xff }
  return open ? Infinity : value
}

/** The parts of a piece that is here as a whole. Stops at the first that does not fit. */
function* parts(bytes: Uint8Array, at = 0, end = bytes.length) {
  while (at < end) {
    const name = lengthOf(bytes[at]), length = at + name < end ? lengthOf(bytes[at + name]) : 9, from = at + name + length
    if (name > 4 || length > 8 || from > end) return
    const to = from + size(bytes, at + name, length)
    if (to > end) return
    yield { id: number(bytes, at, at + name), from, to }
    at = to
  }
}

/** What begins at a byte, whether or not all of it is here. */
function head(bytes: Uint8Array, at: number) {
  const name = lengthOf(bytes[at] ?? 0), length = lengthOf(bytes[at + name] ?? 0), from = at + name + length
  return name > 4 || length > 8 || from >= bytes.length ? null : { id: number(bytes, at, at + name), from, to: from + size(bytes, at + name, length) }
}

const text = new TextDecoder()
const forms: Record<string, Track['form']> = {
  'S_TEXT/UTF8': 'plain', 'S_TEXT/ASCII': 'plain', 'S_TEXT/WEBVTT': 'plain', 'D_WEBVTT/SUBTITLES': 'titled', 'D_WEBVTT/CAPTIONS': 'titled',
  'S_TEXT/ASS': 'styled', 'S_TEXT/SSA': 'styled', S_ASS: 'styled', S_SSA: 'styled',
}

/** Answers null for a track that is no subtitle, or that nothing here can read. */
function readTrack(bytes: Uint8Array, at: number, end: number, index: number): [key: number, track: Track] | null {
  const words = (from: number, to: number) => text.decode(bytes.subarray(from, Math.min(to, from + 200))).replace(/\0+$/, '')
  let key = 0, type = 0, codec = '', name = '', language = 'eng', tag = '', forced = false, hearing = false, commentary = false, usual = USUAL_LENGTH, readable = true
  let packed: Track['packed'] = null
  for (const { id, from, to } of parts(bytes, at, end)) {
    if (id === ID.Number) key = number(bytes, from, to)
    else if (id === ID.Type) type = number(bytes, from, to)
    else if (id === ID.Codec) codec = words(from, to)
    else if (id === ID.Name) name = words(from, to)
    else if (id === ID.Language) language = words(from, to)
    else if (id === ID.LanguageTag) tag = words(from, to)
    else if (id === ID.Forced) forced = number(bytes, from, to) === 1
    else if (id === ID.Hearing) hearing = number(bytes, from, to) === 1
    else if (id === ID.Commentary) commentary = number(bytes, from, to) === 1
    else if (id === ID.DefaultDuration) usual = number(bytes, from, to) / 1e9 || USUAL_LENGTH
    else if (id === ID.Encodings) for (const encoding of parts(bytes, from, to)) {
      if (encoding.id !== ID.Encoding) continue
      let scope = 1, method = 0, settings = new Uint8Array(0), encrypted = false
      for (const part of parts(bytes, encoding.from, encoding.to)) {
        if (part.id === ID.Scope) scope = number(bytes, part.from, part.to)
        else if (part.id === ID.Encryption) encrypted = number(bytes, part.from, part.to) === 1
        else if (part.id === ID.Compression) for (const { id, from, to } of parts(bytes, part.from, part.to)) {
          if (id === ID.Method) method = number(bytes, from, to)
          else if (id === ID.Settings) settings = bytes.slice(from, Math.min(to, from + largestLine))
        }
      }
      if (!(scope & 1)) continue
      if (encrypted || packed || method !== 0 && method !== 3) readable = false
      packed = method === 3 ? settings : 'zlib'
    }
  }
  const form = forms[codec] ?? null
  if (type !== 17 || !key || !(form ? readable : /^S_(HDMV\/PGS|VOBSUB|DVBSUB|IMAGE)/.test(codec))) return null
  // The desktop service has no field for commentary either, and goes by the name.
  const label = `${name || tag || language}${commentary && !/commentary/i.test(name) ? ' (commentary)' : ''}`
  return [key, { index, label, language: tag || language, forced, hearing, form, packed, usual, lines: new Map(), held: 0, waiting: [], viewers: new Set(), changed: false, busy: false }]
}

async function unpack(data: Uint8Array) {
  // A little at a time, because a few bytes can stand for a thousand times as many.
  let at = 0, length = 0
  const packed = new ReadableStream<Uint8Array<ArrayBuffer>>({ pull(out) { if (at < data.length) out.enqueue(data.slice(at, at += 512)); else out.close() } })
  const reader = packed.pipeThrough(new DecompressionStream('deflate')).getReader(), chunks: Uint8Array[] = []
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    chunks.push(part.value); length += part.value.length
    if (length > largestLine) { void reader.cancel().catch(() => {}); return null }
  }
  return join(chunks, length)
}
function join(chunks: Uint8Array[], length: number) {
  const all = new Uint8Array(length)
  let at = 0
  for (const chunk of chunks) { all.set(chunk, at); at += chunk.length }
  return all
}

/** The whole of a line, as it was before it was packed. */
const unwrap = async ({ packed }: Track, data: Uint8Array) => packed === 'zlib' ? await unpack(data).catch(() => null) : packed ? join([packed, data], packed.length + data.length) : data
/** What it says, as plain words. */
function read({ form }: Track, bytes: Uint8Array) {
  let words = text.decode(bytes).replace(/\0/g, '').replace(/\r\n?/g, '\n')
  // The order in the file, layer, style, name, three margins and effect come first. Matroska fixes these, whatever the track's own header says.
  const [mark, count] = form === 'styled' ? [',', 8] : form === 'titled' ? ['\n', 2] : ['', 0]
  for (let index = 0; index < count; index++) {
    const next = words.indexOf(mark)
    if (next < 0) return ''
    words = words.slice(next + 1)
  }
  return spokenText(words, form === 'styled')
}

/** Follows the file from one place on. It takes bytes in whatever pieces they come. */
class Place {
  /** The next byte it needs. */
  at: number
  /** Looking for the next landmark, because the bytes before it make no sense on their own. */
  lost: boolean
  /** Until the first landmark. */
  gap: Gap | null
  private skip = 0
  /** The start of something that is not here as a whole yet. */
  private part: { bytes: Uint8Array; filled: number } | null = null
  private time = 0
  private clusterEnd = Infinity
  private group: { end: number; length: number | null; add: ((length: number | null) => void) | null } | null = null
  private readonly file: FileSubtitles
  /** The time of the one line that is read here, when it is known beforehand. */
  private readonly ticks: number | null
  constructor(file: FileSubtitles, at: number, ticks: number | null = null) {
    this.file = file; this.at = at; this.ticks = ticks
    this.lost = at > 0 && ticks === null
    this.gap = this.lost ? { from: at, to: at, chunks: [] } : null
  }

  feed(bytes: Uint8Array) {
    const { gap, at } = this
    if (gap) gap.to = at + bytes.length
    this.take(bytes)
    if (!gap) return
    // The search has put its end back to the landmark, if there was one.
    gap.chunks.push(bytes.slice(0, Math.max(0, gap.to - at)))
    if (gap.to - gap.from > largestGap) this.gap = null
    else if (!this.gap) this.file.gaps.push(gap)
  }
  /** The same place, to go on from there on its own. */
  fork() {
    const { part, group } = this, other = Object.assign(new Place(this.file, this.at), this) as Place
    other.gap = null; other.part = part && { bytes: part.bytes.slice(), filled: part.filled }; other.group = group && { ...group }
    return other
  }

  private take(bytes: Uint8Array) {
    let at = 0
    while (at < bytes.length) {
      if (this.skip) {
        const count = Math.min(this.skip, bytes.length - at)
        at += count; this.at += count; this.skip -= count
        continue
      }
      const { part } = this
      if (part) {
        const count = Math.min(part.bytes.length - part.filled, bytes.length - at)
        part.bytes.set(bytes.subarray(at, at + count), part.filled)
        part.filled += count; at += count; this.at += count
        if (part.filled < part.bytes.length) return
        const { length } = part.bytes, step = this.step(part.bytes, 0, this.at - length)
        this.part = null
        if (step < 0) { this.part = { bytes: new Uint8Array(-step), filled: length }; this.part.bytes.set(part.bytes) }
        else if (step >= length) this.skip = step - length
        // It was no use after all, so look at the rest of it again.
        else { this.at -= length - step; this.take(part.bytes.subarray(step)) }
        continue
      }
      const step = this.step(bytes, at, this.at)
      if (step < 0) this.part = { bytes: new Uint8Array(-step), filled: 0 }
      else this.skip = step
    }
  }

  /** Looks at what begins here. Answers how far to go on, or, below zero, how many bytes it has to see first. */
  private step(bytes: Uint8Array, at: number, position: number): number {
    if (this.lost) return this.search(bytes, at, position)
    const step = this.element(bytes, at, position), { group } = this
    if (group && step > 0 && position + step >= group.end) { group.add?.(group.length); this.group = null }
    return step
  }

  private search(bytes: Uint8Array, at: number, position: number) {
    let next = at
    for (; next < bytes.length; next++) {
      const first = bytes[next], here = bytes.length - next
      if (first !== 0x1f && first !== 0x1c && first !== 0x16) continue
      if (here < 13) {
        // The rest of it may be on its way.
        const known = Math.min(here, 4), seen = number(bytes, next, next + known)
        if ([...landmarks.keys()].some(id => Math.floor(id / 256 ** (4 - known)) === seen)) return next - at || -13
        continue
      }
      const length = lengthOf(bytes[next + 4])
      if (length <= 8 && landmarks.get(number(bytes, next, next + 4))?.includes(bytes[next + 4 + length])) break
    }
    if (next > at) return next - at
    if (this.gap) { this.gap.to = position; this.gap = null }
    this.lost = false
    return this.element(bytes, at, position)
  }

  private lose() { this.lost = true; this.group = null; return 1 }

  private element(bytes: Uint8Array, at: number, position: number): number {
    const here = bytes.length - at, name = lengthOf(bytes[at])
    if (name > 4) return this.lose()
    if (here <= name) return -name - 1
    const length = lengthOf(bytes[at + name]), head = name + length
    if (length > 8) return this.lose()
    if (here < head) return -head
    const id = number(bytes, at, at + name), whole = head + size(bytes, at + name, length), from = at + head
    if (id === ID.Segment) { this.file.origin = position + head; return head }
    if (id === ID.Cluster) { this.time = 0; this.clusterEnd = position + whole; this.group = null; return head }
    // A piece that runs out of its cluster is not what it seems.
    if (whole === Infinity || position < this.clusterEnd && position + whole > this.clusterEnd) return this.lose()
    if (id === ID.BlockGroup) { this.group = { end: position + whole, length: null, add: null }; return head }
    if (id === ID.Timestamp || id === ID.BlockDuration) {
      if (whole > head + 8) return this.lose()
      if (here < whole) return -whole
      const value = number(bytes, from, at + whole)
      if (id === ID.Timestamp) this.time = value
      else if (this.group) this.group.length = value
      return whole
    }
    if (id === ID.Info || id === ID.Tracks || id === ID.Cues) {
      if (whole > largestHeader || this.file.knows(id)) return whole
      if (here < whole) return -whole
      this.file.describe(id, bytes, from, at + whole)
      return whole
    }
    if (id !== ID.SimpleBlock && id !== ID.Block) return passed.has(id) ? whole : this.lose()
    const enough = Math.min(whole, head + 12)
    if (here < enough) return -enough
    const long = lengthOf(bytes[from]), data = from + long + 3
    if (long > 8 || data > at + whole) return whole
    // Lines are never packed several to a block.
    if (whole > largestLine || bytes[data - 1] & 6 || !this.file.wants(size(bytes, from, long))) return whole
    if (here < whole) return -whole
    const key = size(bytes, from, long), ticks = this.ticks ?? this.time + (number(bytes, data - 3, data - 1) << 16 >> 16), line = bytes.slice(data, at + whole)
    const add = (length: number | null) => this.file.add(key, position, ticks, length, line)
    if (this.group && id === ID.Block) this.group.add = add
    else add(null)
    return whole
  }
}

let files = 0
/** The subtitles in one file, and every line of them that has gone by. */
export class FileSubtitles {
  private readonly name = `in-file:${++files}`
  private readonly known = new Map<number, Track>()
  private readonly seen = new Set<number>()
  /** Where the file counts its own places from. */
  origin = 0
  /** Its list of which line is where. */
  private index: Uint8Array | null = null
  private places: Place[] = []
  gaps: Gap[] = []
  /** Seconds in one tick of the file's clock. */
  private tick = 1e-3
  /** What the player takes off the file's times. Known before anyone looks at a line. */
  shift = 0
  private held = 0
  /** Nothing in here can be read, or no more of it. */
  private over = false

  /** Takes a piece of the file on its way to the player. It never stands in the way of the picture. */
  pass(position: number, bytes: Uint8Array) {
    if (this.over || !bytes.length) return
    try { this.follow(position, bytes) } catch { this.over = true }
    if (this.over) this.places = this.gaps = []
  }

  private follow(position: number, bytes: Uint8Array) {
    const end = position + bytes.length
    const met = this.places.filter(place => place.at >= position && place.at < end)
    if (!met.some(place => place.at === position)) met.push(new Place(this, position))
    for (const place of met) place.feed(bytes.subarray(place.at - position))
    // They are all at the same byte now, and one that knows where it is can speak for the rest.
    const best = met.find(place => !place.lost) ?? met[0]
    this.places = this.places.filter(place => !met.includes(place))
    for (const { gap } of met) if (gap && gap !== best.gap) this.gaps.push(gap)
    // Where an earlier jump came in partway through a cluster, this one may know the beginning of it. That can lead on to the next.
    for (let next: Place | null = best; next && !next.lost;) next = this.fill(next)
    this.places = [...this.places, best].slice(-mostPlaces); this.gaps = this.gaps.slice(-mostPlaces)
  }
  /** Goes on through a gap that begins where a place is. */
  private fill(place: Place) {
    const within = (gap: Gap | null) => Boolean(gap && place.at >= gap.from && place.at < gap.to)
    const other = this.places.find(({ gap }) => within(gap)), gap = other?.gap ?? this.gaps.find(within)
    if (!gap) return null
    const next = place.fork()
    let at = gap.from
    for (const chunk of gap.chunks) { if (at + chunk.length > next.at) next.feed(chunk.subarray(next.at - at)); at += chunk.length }
    if (other) this.places[this.places.indexOf(other)] = next
    else this.gaps = this.gaps.filter(item => item !== gap)
    return next
  }

  knows(id: number) { return this.seen.has(id) }
  describe(id: number, bytes: Uint8Array, at: number, end: number) {
    this.seen.add(id)
    if (id === ID.Cues) { this.index = bytes.slice(at, end); return }
    let index = 0
    for (const part of parts(bytes, at, end)) {
      if (id === ID.Info && part.id === ID.TimestampScale) this.tick = number(bytes, part.from, part.to) / 1e9 || this.tick
      if (id !== ID.Tracks || part.id !== ID.Track) continue
      // FFmpeg counts them the same way, so a track has one number on the web and on desktop.
      const [key, track] = readTrack(bytes, part.from, part.to, index++) ?? []
      if (key && track && !this.known.has(key) && this.known.size < mostTracks) this.known.set(key, track)
    }
    if (id === ID.Tracks && ![...this.known.keys()].some(key => this.wants(key))) this.over = true
  }
  wants(key: number) { return Boolean(this.known.get(key)?.form) }

  add(key: number, position: number, ticks: number, length: number | null, data: Uint8Array) {
    const track = this.known.get(key)
    if (!track || track.lines.has(position)) return
    const start = ticks * this.tick, line: Line = { start, end: start + (length === null ? track.usual : length * this.tick), data, cue: null, weight: 0 }
    if (!(line.end > start)) return
    track.lines.set(position, line)
    track.waiting.push(line)
    if (track.waiting.length > 2 * mostCues) track.waiting = track.waiting.filter(line => line.data)
    this.weigh(track, line, data.length + lineCost)
    if (track.viewers.size) void this.show(track)
  }
  private weigh(track: Track, line: Line, weight: number) {
    const more = weight - line.weight
    line.weight = weight; track.held += more; this.held += more
    if (more <= 0) return
    // The oldest go first, from the track that has the most. They come by again when someone goes back to them.
    if (track.lines.size > mostCues) this.drop(track)
    while (this.held > mostHeld) this.drop([...this.known.values()].reduce((most, other) => other.held > most.held ? other : most))
  }
  /** Lets go of a tenth, because looking for the oldest one takes long. */
  private drop(track: Track) {
    let count = Math.ceil(track.lines.size / 10)
    for (const [position, line] of track.lines) {
      if (!count--) break
      track.lines.delete(position); this.weigh(track, line, 0); line.data = null
    }
    track.changed = true
  }

  /** What the player says is in the file. */
  get tracks(): NonNullable<PlayerState['subtitleTracks']> {
    return [...this.known.values()].map(track => ({
      id: String(track.index), label: track.label, language: track.language, forced: track.forced, hearing: track.hearing, text: Boolean(track.form),
      url: track.form && `${this.name}/${track.index}`, ...track.form && { watch: (show: (cues: SubtitleCue[]) => void) => this.watch(track, show) },
    }))
  }

  /** Someone looks at one of the tracks. */
  get watched() { return [...this.known.values()].some(track => track.viewers.size) }
  /** Lines someone would be reading at a time, but that lie before the part of the file fetched for it. Only some files list them. */
  before(time: number): Mark[] {
    const { index } = this, marks: Mark[] = [], now = (time + this.shift) / this.tick
    if (!index || !this.watched) return marks
    for (const point of parts(index)) {
      let ticks = 0
      if (point.id === ID.CuePoint) for (const part of parts(index, point.from, point.to)) {
        if (part.id === ID.CueTime) ticks = number(index, part.from, part.to)
        if (ticks > now || ticks < now - LOOK_BACK / this.tick) break
        if (part.id !== ID.CuePositions) continue
        let key = 0, cluster = 0, inside = 0, length = 0
        for (const { id, from, to } of parts(index, part.from, part.to)) {
          const value = number(index, from, to)
          if (id === ID.CueTrack) key = value
          else if (id === ID.CueCluster) cluster = value
          else if (id === ID.CueInside) inside = value
          else if (id === ID.CueLength) length = value
        }
        const track = this.known.get(key), at = this.origin + cluster + 5 + inside
        if (!track?.viewers.size || !inside || ticks + length <= now) continue
        marks.push({ track, key, ticks, at })
      }
    }
    return marks.slice(-mostListed).filter(({ track, at }) => ![...track.lines.keys()].some(position => position >= at && position < at + 24)).slice(-mostRecalled)
  }
  /** Reads one of those from the bytes that begin at it. The length of the cluster's own beginning isn't listed, so it lies up to 7 bytes further on. */
  recall({ key, ticks, at }: Mark, bytes: Uint8Array) {
    for (let skip = 0; skip < 8; skip++) {
      const outer = head(bytes, skip), grouped = outer?.id === ID.BlockGroup, block = grouped ? head(bytes, outer.from) : outer
      if (!outer || !block || block.id !== (grouped ? ID.Block : ID.SimpleBlock) || size(bytes, block.from, lengthOf(bytes[block.from])) !== key) continue
      if (outer.to <= bytes.length) new Place(this, at + skip, ticks).feed(bytes.subarray(skip, outer.to))
      return
    }
  }

  /** Hands over the lines so far, and again when there are more, until the answer is called. */
  private watch(track: Track, show: (cues: SubtitleCue[]) => void) {
    track.viewers.add(show); track.changed = true
    void this.show(track)
    return () => { track.viewers.delete(show) }
  }

  /** Reads the lines of a track someone looks at, a few at a time. The last to arrive come first, because they are closest to what is playing. */
  private async show(track: Track) {
    if (track.busy) return
    track.busy = true
    let shown = -Infinity
    while (track.viewers.size && (track.waiting.length || track.changed)) {
      const until = performance.now() + WORK
      for (let line = track.waiting.pop(); line; line = track.waiting.pop()) {
        const bytes = line.data && await unwrap(track, line.data)
        // It may have been dropped by now.
        if (line.data) {
          const words = bytes && read(track, bytes)
          line.data = null
          // The words can hold on to all of the text they came from.
          this.weigh(track, line, 2 * (bytes?.length ?? 0) + lineCost)
          if (words) { line.cue = { start: line.start - this.shift, end: line.end - this.shift, text: words }; track.changed = true }
        }
        if (performance.now() > until) break
      }
      if (track.changed && performance.now() - shown >= REST) {
        track.changed = false; shown = performance.now()
        const cues = [...track.lines.values()].flatMap(line => line.cue ?? []).sort((a, b) => a.start - b.start)
        for (const viewer of track.viewers) viewer(cues)
      }
      await new Promise(resolve => setTimeout(resolve, track.waiting.length ? 0 : REST))
    }
    track.busy = false
  }
}
