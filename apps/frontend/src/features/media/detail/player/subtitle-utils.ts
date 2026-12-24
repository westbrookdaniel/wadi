export type SubtitleCue = {
  start: number
  end: number
  text: string
}

// Files come from strangers. These are far above any real one, and no pattern below looks at a letter more than a few times.
export const mostCues = 50_000, longestCue = 5000

/** SubRip and WebVTT, or the spoken lines of an SSA or ASS file. */
export function parseSubtitleText(text: string): SubtitleCue[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/)
  return lines.some(line => /^\[events\]\s*$/i.test(line)) ? parseDialogue(lines) : parseCues(lines)
}

function parseCues(lines: string[]): SubtitleCue[] {
  const cues: SubtitleCue[] = []
  for (let index = 0; index < lines.length; index++) {
    if (!lines[index].includes('-->')) continue
    const [start, end] = lines[index].split('-->').map(value => parseTimestamp(value.trim().split(/\s+/)[0]))
    const words: string[] = []
    while (index + 1 < lines.length && lines[index + 1].trim() && !lines[index + 1].includes('-->')) words.push(lines[++index])
    // Some files leave out the empty line, so the next cue's number is in the way.
    if (lines[index + 1]?.includes('-->') && /^\s*\d+\s*$/.test(words.at(-1) ?? '')) words.pop()
    addCue(cues, start, end, words.join('\n'))
  }
  return cues
}

function parseDialogue(lines: string[]): SubtitleCue[] {
  const cues: SubtitleCue[] = []
  let fields = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'], events = false
  for (const line of lines) {
    const section = /^\s*\[(.+)\]\s*$/.exec(line)?.[1]
    if (section) events = section.toLowerCase() === 'events'
    const [, kind, value] = events ? /^\s*(format|dialogue)\s*:\s*(.*)$/i.exec(line) ?? [] : []
    if (!kind) continue
    if (kind.toLowerCase() === 'format') { fields = value.toLowerCase().split(',').map(field => field.trim()); continue }
    const parts = value.split(',')
    // The text comes last and can have commas of its own.
    const text = parts.slice(fields.length - 1).join(',').slice(0, longestCue)
    addCue(cues, parseTimestamp(parts[fields.indexOf('start')]?.trim() ?? ''), parseTimestamp(parts[fields.indexOf('end')]?.trim() ?? ''), text, true)
  }
  return cues.sort((a, b) => a.start - b.start)
}

/** What a line says, as plain words. Styled ones come from an SSA or ASS file, and may say nothing. */
export function spokenText(words: string, styled = false) {
  const text = words.slice(0, longestCue)
  if (!styled) return cleanSubtitleText(text)
  // A drawing is shapes written as numbers, not words.
  return /\{[^{}]*\\p[1-9]/.test(text) ? '' : cleanSubtitleText(text.replace(/\{[^{}]*\}/g, '').replace(/\\[hn]/g, ' '))
}

function addCue(cues: SubtitleCue[], start: number, end: number, words: string, styled = false) {
  if (cues.length >= mostCues) return
  const text = spokenText(words, styled)
  if (Number.isFinite(start) && Number.isFinite(end) && text) cues.push({ start, end, text })
}

function parseTimestamp(value: string) {
  const normalized = value.replace(',', '.')
  const parts = normalized.split(':')
  if (parts.length < 2 || parts.length > 3) {
    return NaN
  }
  const secondsWithMs = Number(parts[parts.length - 1])
  const minutes = Number(parts[parts.length - 2])
  const hours = parts.length === 3 ? Number(parts[0]) : 0
  if (![hours, minutes, secondsWithMs].every(Number.isFinite)) {
    return NaN
  }
  return hours * 3600 + minutes * 60 + secondsWithMs
}

// Addons also use a few codes of their own, and names.
const languageAliases: Record<string, string> = {
  jap: 'ja', pob: 'pt-br', pb: 'pt-br', scc: 'sr', nb: 'no', nob: 'no', zht: 'zh-hant', zhs: 'zh-hans', 'zh-tw': 'zh-hant', 'zh-hk': 'zh-hant', 'zh-cn': 'zh-hans', 'zh-sg': 'zh-hans',
  'portuguese (brazil)': 'pt-br', 'portuguese (br)': 'pt-br', 'spanish (latin america)': 'es-419', 'chinese (simplified)': 'zh-hans', 'chinese (traditional)': 'zh-hant',
}
// Making one of these takes far longer than using it.
const languageNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' })
const namedLanguages = new Map('en fr de es es-419 it pt pt-br ja ko zh zh-hans zh-hant ru uk ar he fa hi bn ta te ur nl pl tr sv no da fi is cs sk hu ro bg hr sr sl mk sq bs el et lv lt ca id ms fil th vi'.split(' ').map(code => [languageNames.of(code)?.toLowerCase(), code]))
const normalized = new Map<string, string>()
/** The shortest usual code, in lower case, such as "en" for "eng" or "English". */
export function normalizeLanguage(language: string) {
  const known = normalized.get(language)
  if (known !== undefined) return known
  const text = language.trim().slice(0, 100).toLowerCase().replace(/_/g, '-'), plain = text.replace(/\s*[([].*$/, '')
  let code = languageAliases[text] ?? namedLanguages.get(text) ?? namedLanguages.get(plain) ?? plain
  try { code = Intl.getCanonicalLocales(code)[0]?.toLowerCase() ?? code } catch { /* Not a language code. */ }
  code = languageAliases[code] ?? code
  normalized.set(language, code)
  return code
}
export function languageName(language: string) {
  const code = normalizeLanguage(language)
  if (!code || code === 'und') return 'Unknown language'
  try { return languageNames.of(code) ?? 'Unknown language' } catch { return 'Unknown language' }
}
/** 2 for the same language, 1 for another form of it, such as Portuguese for Brazilian Portuguese. */
export function languageCloseness(a: string, b: string) {
  const [one, other] = [normalizeLanguage(a) || 'und', normalizeLanguage(b) || 'und']
  if (one === other) return 2
  if (one.split('-')[0] !== other.split('-')[0]) return 0
  // Someone who reads one kind of Chinese writing may not read the other.
  return one.startsWith('zh-') && other.startsWith('zh-') ? 0 : 1
}

// Subtitle files often include legacy font tags or ASS styling. Keep their text,
// line breaks and entities without injecting any supplied HTML into the page.
function cleanSubtitleText(text: string) {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
  return text.replace(/<br[\s/]*>/gi, '\n').replace(/<[^<>]*>/g, '').replace(/\{\\[^{}]*\}/g, '').replace(/\\N/g, '\n')
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole: string, entity: string) => {
      if (!entity.startsWith('#')) return entities[entity.toLowerCase()] ?? whole
      const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1))
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    }).trim()
}
