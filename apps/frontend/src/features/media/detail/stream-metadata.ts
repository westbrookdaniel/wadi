import { z } from 'zod'

type MetadataValue<T> = { value: T; source: 'structured' | 'filename' | 'description' | 'title' } | { value: null; source: 'unknown' }
const unknownValue = <T>(): MetadataValue<T> => ({ value: null, source: 'unknown' })
export type StreamMetadata = ReturnType<typeof parse>

const languageNames: Array<[string, RegExp]> = ([
  ['en', 'english|eng'], ['es', 'spanish|spa|español|castellano|latino'], ['fr', 'french|fra|fre|français|vff|vostfr|truefrench'], ['de', 'german|deu|ger|deutsch'],
  ['ja', 'japanese|jpn'], ['hi', 'hindi|hin'], ['it', 'italian|ita'], ['pt', 'portuguese|por'], ['ru', 'russian|rus'], ['ko', 'korean|kor'], ['zh', 'chinese|mandarin|cantonese'],
  ['ta', 'tamil'], ['te', 'telugu'], ['ml', 'malayalam'], ['bn', 'bengali'], ['ar', 'arabic'], ['tr', 'turkish'], ['pl', 'polish'], ['nl', 'dutch'], ['sv', 'swedish'], ['no', 'norwegian'],
  ['da', 'danish'], ['fi', 'finnish'], ['cs', 'czech'], ['hu', 'hungarian'], ['ro', 'romanian'], ['el', 'greek'], ['he', 'hebrew'], ['uk', 'ukrainian|ukr'], ['vi', 'vietnamese'], ['th', 'thai'], ['id', 'indonesian'],
] as const).map(([code, names]) => [code, new RegExp(`(?<![\\p{L}\\p{N}])(?:${names})(?![\\p{L}\\p{N}])|(?:audio|language)\\s*[:=]\\s*${code}\\b`, 'iu')])
// Several addons list languages as flags only.
const flagLanguages: Record<string, string> = {
  GB: 'en', US: 'en', AU: 'en', ES: 'es', MX: 'es', FR: 'fr', DE: 'de', JP: 'ja', IN: 'hi', IT: 'it', PT: 'pt', BR: 'pt', RU: 'ru', KR: 'ko', CN: 'zh', TW: 'zh', SA: 'ar', TR: 'tr', PL: 'pl', NL: 'nl',
  SE: 'sv', NO: 'no', DK: 'da', FI: 'fi', CZ: 'cs', HU: 'hu', RO: 'ro', GR: 'el', IL: 'he', UA: 'uk', VN: 'vi', TH: 'th', ID: 'id',
}

/** What comes after the year or episode number. Before it is the title, where "Italian" or "Web" says nothing about the file. */
function afterTitle(line: string) {
  const marker = [...line.matchAll(/(?<![a-z0-9])(?:(?:19|20)\d{2}(?![a-z0-9])|S\d{1,3}[ ._-]*E\d{1,4}|S\d{1,2}(?![a-z0-9])|\d{1,2}x\d{1,4}(?![a-z0-9]))/gi)].find(match => match.index > 0)
  return marker ? line.slice(marker.index + marker[0].length) : line
}

/** Names that start like this describe the file: its picture, sound, words, edition, or the service it came from. */
const notAGroup = new RegExp(`^(?:${[
  'web(?:[ ._-]?(?:dl|rip))?|dl|\\w*rip|ray|blu[ ._-]?ray|bd(?:mv|remux)?|dvd\\d?|hdtv|hdcam|cam|remux|uhd|fhd|hd|sd|sdr|hdr\\d*|hlg|dv|dovi|dolby|4k|\\d+(?:p|i|bit|fps)|hi10p?|main10|hevc|avc|av1|vp9|xvid|divx|[xh][ ._-]?26\\d|mp4|mkv|avi',
  'aac\\d*|flac|opus|mp3|e?[ ._-]?ac[ ._-]?3|dd[p+]?\\d*|dts\\w*|ma|truehd|atmos|(?:multi|dual)?audio|multi|dual|(?:e|fan|hard|soft|multi)?sub(?:s|bed|title[sd]?)?|dub(?:s|bed)?|raws?|legendado|dublado|lektor|napisy|vost\\w*|vf[fiq]?|ch[st]|big5|jp(?:sc|tc)?|cn|gb|pt|br|pl|nl',
  'batch|complete|end|final|finale|pilot|season|part|vol(?:ume)?|episode|s\\d+|v\\d|specials?|ova|ona|oad|nc(?:op|ed)|movie|film|tv|series|anime|(?:un)?censored|uncut|unrated|extended|theatrical|director\'?s|remaster(?:ed)?|imax|criterion|colou?rized|repack|proper|upscaled',
  'amzn|nf|netflix|dsnp|hmax|hulu|atvp|cr|crunchyroll|(?:un)?cached|download|instant|rd|ad|pm|tb',
].join('|')})(?![\\p{L}\\p{N}])`, 'iu')

/** The name when it can be a release group. Nothing is better than a wrong one. */
function groupName(name = '') {
  const group = name.trim()
  return /^(?=.{2,30}$)(?=.*\p{L})[\p{L}\p{N}][\p{L}\p{M}\p{N} ._&-]*$/u.test(group) && !notAGroup.test(group) && !languageNames.some(([, pattern]) => pattern.test(group)) ? group : null
}

/** What follows an addon's symbol, up to the next one. */
const afterSymbol = (line: string, symbol: string | RegExp) => line.split(symbol)[1]?.split(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/u)[0].replace(/^\uFE0F/, '').trim()

function labelledGroup(text: string) {
  for (const line of text.split('\n')) {
    // StremThru writes the edition after 🏷 and the group after ⚙, then where it is from. For the rest ⚙ is where it is from.
    const from = Math.max(line.lastIndexOf('🔍'), line.lastIndexOf('🔗')), before = (symbol: string) => line.includes(symbol) && line.indexOf(symbol) < from
    const group = groupName(before('⚙') ? afterSymbol(line, '⚙') : before('🏷') ? '' : afterSymbol(line, '🏷')?.split(/[|•]/)[0])
    if (group) return group
  }
  return null
}

function dashedGroup(text: string) {
  for (const line of text.split('\n')) {
    const group = groupName(line.match(/[a-z0-9)\]]-([a-z][a-z0-9]{1,14})(?:\[[^\]]*\])?(?:\.(?:mkv|mp4|avi|webm|ts|m2ts))?\s*$/i)?.[1])
    if (group) return group
  }
  return null
}

/** Fansub releases name the group in brackets before the title, or as the last of several after it. */
function bracketedGroup(text: string) {
  for (const line of text.split('\n')) {
    const file = line.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '').replace(/\.(?:mkv|mp4|avi|webm|ts|m2ts)\s*$/i, '').trim()
    // Only a line that names an episode or a year is a file name. Addons also put their own tags in brackets.
    if (afterTitle(file) === file && !/^\[[^\]]+\].* - \d/.test(file)) continue
    // With no title after it, what is in the first brackets is the title. One tag after a plain name is usually the site's.
    for (const name of [file.match(/^\[(\p{L}[^\]]{1,19})\]\s*(?=\p{L})(?!S\d)/iu)?.[1], file.match(/[\])]\s*\[([a-z][a-z0-9_-]{1,19})\]$/i)?.[1]]) {
      const group = groupName(name)
      if (group && !/^[\da-f]{8}$/i.test(group) && !/^(?:www|rarbg|rartv|eztv\w*|ettv|tgx|\w*torrent\w*)(?![a-z])|[ .](?:to|com|org|net|mx|re|cc|me|io|tv)$/i.test(group)) return group
    }
  }
  return null
}

/** Fansub and scene words for subtitles in one language. */
const subtitleWords: Array<[string, RegExp]> = [['en', /(?<![\p{L}\p{N}])e-?subs?(?![\p{L}\p{N}])/iu], ['fr', /(?<![\p{L}\p{N}])vost(?:fr|f)?(?![\p{L}\p{N}])/iu]]
/** "Eng.Subs", "French-subbed". Not "No English subs", and not hard ones, which are part of the picture. */
const subtitledIn = /(?<![\p{L}\p{N}])(?<!(?<![\p{L}\p{N}])(?:no|without)[ ._-]{1,3})(\p{L}{2,12})[ ._-]+(?:(?:soft|full)[ ._-]?)?sub(?:s|bed|titles?|titled)?(?![\p{L}\p{N}])/giu
/** "Subs: English, French", up to what is next. */
const subtitleList = /(?<![\p{L}\p{N}])sub(?:s|titles?)?\s*[:([]\s*([^\])|\n]*)|[📝💬🗨]([^\p{Extended_Pictographic}\n]*)/giu
/** The items of a list before the first that is about the sound, as in "English, Audio: Hindi". */
function beforeSound(list: string) {
  const items = list.split(/[,;/+&|•]|\s-\s/), sound = items.findIndex(item => /audio|dub|sound/i.test(item))
  return items.slice(0, sound < 0 ? undefined : sound).join(' ')
}
const several = (what: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${what})(?![\\p{L}\\p{N}])`, 'iu')
const severalSubtitles = several('m-?subs?|multi(?:ple)?[ ._-]*sub(?:s|bed|titles?)?'), severalLanguages = several('(?:dual|multi(?:ple)?)[ ._-]*audio')

/** Far more than any addon needs to describe a source. What is longer would only slow the whole list down. */
const LONGEST_TEXT = 2000

const parsed = new WeakMap<object, StreamMetadata>()
/** Conservative, deterministic extraction. Unknown means unknown, never an assumed capability. */
export function parseStreamMetadata(input: unknown): StreamMetadata {
  // Lists ask for the same few hundred sources again on every render.
  const known = typeof input === 'object' && input ? parsed.get(input) : undefined
  const result = known ?? parse(input)
  if (!known && typeof input === 'object' && input) parsed.set(input, result)
  return result
}

function parse(input: unknown) {
  // Parse each field separately so one malformed provider field does not discard the others.
  const object = z.record(z.string(), z.unknown()).safeParse(input)
  const raw = object.success ? object.data : {}
  const field = <T>(schema: z.ZodType<T>, value: unknown): T | undefined => { const result = schema.safeParse(value); return result.success ? result.data : undefined }
  const hintFields = field(z.record(z.string(), z.unknown()), raw.behaviorHints) ?? {}
  const hints = { filename: field(z.string(), hintFields.filename), videoSize: field(z.number().finite().positive(), hintFields.videoSize), bingeGroup: field(z.string(), hintFields.bingeGroup) }
  const words = (value: unknown) => field(z.string(), value)?.slice(0, LONGEST_TEXT)
  const filename = words(hints.filename ?? raw.filename)
  const description = words(raw.description)
  const title = words(raw.title)
  const name = words(raw.name)
  const sources: Array<{ text: string; details: string; source: 'filename' | 'description' | 'title' }> = []
  const add = (text: string | undefined, source: 'filename' | 'description' | 'title') => { if (text) sources.push({ text, details: text.split('\n').map(afterTitle).join('\n'), source }) }
  add(filename, 'filename'); add(description, 'description'); add(title, 'title'); add(name, 'title')
  function extract<T>(parse: (text: string) => T | null, part: 'text' | 'details' = 'text'): MetadataValue<T> {
    for (const entry of sources) { const value = parse(entry[part]); if (value !== null) return { value, source: entry.source } }
    return unknownValue<T>()
  }
  function structured<T>(value: unknown, parse: (text: string) => T | null, fallback: () => MetadataValue<T>): MetadataValue<T> {
    const parsed = typeof value === 'string' || typeof value === 'number' ? parse(String(value)) : null
    return parsed !== null ? { value: parsed, source: 'structured' } : fallback()
  }
  const resolution = (text: string) => {
    const match = text.match(/(?:^|[^a-z0-9])(2160|1440|1080|720|576|480)(?:[pi])?(?=$|[^a-z0-9])/i)
    return match ? Number(match[1]) : /(?:^|[^a-z0-9])(?:4k|uhd)(?=$|[^a-z0-9])/i.test(text) ? 2160 : null
  }
  const codec = (text: string) => /\b(?:hevc|[hx][ ._-]?265)\b/i.test(text) ? 'HEVC' : /\b(?:avc|[hx][ ._-]?264)\b/i.test(text) ? 'H.264' : /\bav1\b/i.test(text) ? 'AV1' : /\bvp9\b/i.test(text) ? 'VP9' : null
  const named = (text: string) => {
    const flags = [...text.matchAll(/[\u{1F1E6}-\u{1F1FF}]{2}/gu)].flatMap(([flag]) => flagLanguages[[...flag].map(letter => String.fromCharCode((letter.codePointAt(0) ?? 0) - 0x1F1E6 + 65)).join('')] ?? [])
    return [...new Set([...languageNames.flatMap(([language, pattern]) => pattern.test(text) ? [language] : []), ...flags])]
  }
  const languages = (text: string) => {
    // Subtitle languages say nothing about the sound.
    const values = named(text.replace(/(?:(?<![\p{L}\p{N}])\p{L}{2,10}[ ._-]+)?(?<![\p{L}\p{N}])(?:e|multi)?[ ._-]?sub(?:s|bed|titles?)?(?![\p{L}\p{N}]).*|[📝💬🗨].*/giu, ''))
    return values.length ? values : null
  }
  // A file name often gives one language where the addon's own text lists them all.
  const spoken = (without?: RegExp) => sources.map(({ details, source }) => ({ value: languages(without ? details.replace(without, ' ') : details), source })).reduce<MetadataValue<string[]>>(
    (best, next) => next.value && next.value.length > (best.value?.length ?? 0) ? { value: next.value, source: next.source } : best, unknownValue<string[]>())
  const heard = structured(raw.language, text => /^[a-z]{2,3}(?:-[a-z]{2})?$/i.test(text) ? [text.toLowerCase()] : languages(text), () => spoken())
  const read = (text: string) => [...subtitleWords.flatMap(([language, pattern]) => pattern.test(text) ? [language] : []), ...[...text.matchAll(subtitledIn)].flatMap(([, word]) => named(word)), ...[...text.matchAll(subtitleList)].flatMap(([, listed, after]) => named(beforeSound(listed ?? after)))]
  const episode = extract(text => {
    const match = text.match(/\bS(\d{1,3})[ ._-]*E(\d{1,4})(?:[ ._-]*E(\d{1,4})|[ ._]*-[ ._]*(\d{1,4}))?/i) ?? text.match(/\b(\d{1,3})x(\d{1,4})\b/i)
    return match ? { season: Number(match[1]), episode: Number(match[2]), ...((match[3] ?? match[4]) && Number(match[3] ?? match[4]) > Number(match[2]) ? {lastEpisode:Number(match[3] ?? match[4])} : {}) } : null
  })
  return {
    resolution: structured(raw.resolution ?? raw.quality, resolution, () => extract(resolution)),
    codec: structured(raw.codec, codec, () => extract(codec)),
    sourceQuality: extract(text => /\bremux\b/i.test(text) ? 'REMUX' : /\b(?:blu[ ._-]?ray|b[dr]rip)\b/i.test(text) ? 'BluRay' : /\bweb[ ._-]?dl\b/i.test(text) ? 'WEB-DL' : /\bweb[ ._-]?rip\b/i.test(text) ? 'WEBRip' : /\bhdtv\b/i.test(text) ? 'HDTV'
      : /\b(?:hd[ ._-]?cam|cam[ ._-]?rip|telesync|telecine|hd[ ._-]?t[sc]|pre[ ._-]?dvd)\b/i.test(text) || /\bCAM\b/.test(text) ? 'CAM' : /\bdvd(?:[ ._-]?rip)?\b/i.test(text) ? 'DVD' : /\bWEB\b/.test(text) ? 'WEB' : null, 'details'),
    hdr: extract(text => /\b(?:dolby[ ._-]?vision|dovi|dv)\b/i.test(text) ? 'Dolby Vision' : /\bhdr10\+/i.test(text) ? 'HDR10+' : /\bhdr10\b/i.test(text) ? 'HDR10' : /\bhlg\b/i.test(text) ? 'HLG' : /\bhdr\b/i.test(text) ? 'HDR' : /\bsdr\b/i.test(text) ? 'SDR' : null, 'details'),
    audio: extract(text => /\batmos\b/i.test(text) ? 'Atmos' : /\btruehd(?=\d|\b)/i.test(text) ? 'TrueHD' : /\bdts[ ._-]?hd\b/i.test(text) ? 'DTS-HD' : /\bdts\b/i.test(text) ? 'DTS' : /\b(?:e[ ._-]?ac[ ._-]?3|ddp|dd\+)(?=\d|\b|\W)/i.test(text) ? 'EAC3' : /\b(?:ac[ ._-]?3|dd(?=[ ._-]?\d\.\d))/i.test(text) ? 'AC3' : /\bflac(?=\d|\b)/i.test(text) ? 'FLAC' : /\baac(?=\d|\b)/i.test(text) ? 'AAC' : null, 'details'),
    // Not the start of a size or speed ("5.1 GB"), and not a rating.
    audioChannels: extract(text => text.match(/(?<!\d|\d\.|⭐\uFE0F?\s*|imdb[: ]*)([257]\.1|2\.0)(?!\d|\s*[kmgt]i?b)/iu)?.[1] ?? null, 'details'),
    languages: heard,
    /** The same, but "VOSTFR" is the original sound with French subtitles, so it isn't French to listen to. */
    spokenLanguages: heard.source !== 'structured' && sources.some(({ details }) => /vost/i.test(details)) ? spoken(/vost\p{L}*/giu).value : heard.value,
    /** Not a language, only that there is more than one. */
    severalLanguages: sources.some(({ details }) => severalLanguages.test(details)),
    subtitleLanguages: [...new Set(sources.flatMap(({ details }) => read(details)))],
    severalSubtitles: sources.some(({ details }) => severalSubtitles.test(details)),
    sizeBytes: hints?.videoSize ? {value:hints.videoSize,source:'structured' satisfies 'structured'} : extract(text => {
      const match=text.match(/\b(\d+(?:\.\d+)?)\s*(GiB|MiB|GB|MB)\b(?!\/s)/i)
      if (!match) return null
      const unit=match[2].toLowerCase(), base=unit.includes('i')?1024:1000
      const bytes = Number(match[1]) * base ** (unit.startsWith('g')?3:2)
      return bytes > 0 && Number.isSafeInteger(Math.round(bytes)) ? Math.round(bytes) : null
    }),
    episode,
    /** Who released the file, and where the addon found it. Only used to tell two alike sources apart. */
    releaseGroup: [labelledGroup, dashedGroup, bracketedGroup].map(read => extract(read)).find(found => found.value) ?? unknownValue<string>(),
    site: extract(text => {
      // In an addon's name these symbols say what kind of link it is.
      if (text === name) return null
      for (const line of text.split('\n')) {
        const site = afterSymbol(line, /[🔎🔍🔗]/u) ?? afterSymbol(line, '⚙')
        if (!site || site.length > 40) continue
        // Comet writes who told it as well, as in "Torrentio|EXT", and its own word for what someone already has.
        if (/(?:^|\|)DebridAccount(?:\||$)/i.test(site)) return 'In your library'
        const last = site.split('|').findLast(part => part.trim())?.trim()
        if (last && last.length > 1 && !/^direct(?: stream)?$/i.test(last)) return last
      }
      return null
    }),
    bingeGroup: hints?.bingeGroup ? {value:hints.bingeGroup,source:'structured' satisfies 'structured'} : unknownValue<string>(),
    raw: { filename, description, title, name },
  }
}

export const resolutionLabel = (value: number) => value === 2160 ? '4K' : `${value}p`
const qualityNames: Record<string, string> = { REMUX: 'Remux', BluRay: 'Blu-ray', CAM: 'Camera copy' }
/** The words for a source's picture, each null when it is not known. */
export function pictureFacts(stream: unknown) {
  const { resolution, hdr, sourceQuality, codec } = parseStreamMetadata(stream)
  return {
    resolution: resolution.value ? resolutionLabel(resolution.value) : null,
    range: hdr.value === 'SDR' ? null : hdr.value,
    quality: sourceQuality.value && (qualityNames[sourceQuality.value] ?? sourceQuality.value),
    codec: codec.value,
  }
}

/** A few words for a small label, such as "4K Dolby Vision". Null when nothing is known. */
export function describeStream(stream: unknown) {
  const { resolution, range, quality } = pictureFacts(stream)
  return [resolution, range].filter(Boolean).join(' ') || quality
}
