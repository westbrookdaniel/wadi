import { normalizeLanguage } from './subtitle-utils'

/** What older files in each language were usually saved as. */
const legacy: Record<string, string[]> = Object.fromEntries([
  ['windows-1250', 'pl cs sk hu sl hr bs ro sr sq'], ['windows-1251', 'ru uk bg mk be'], ['windows-1253', 'el'], ['windows-1254', 'tr az'],
  ['windows-1255', 'he'], ['windows-1256', 'ar fa ur'], ['windows-1257', 'lt lv et'], ['windows-1258', 'vi'], ['windows-874', 'th'],
  ['shift_jis euc-jp', 'ja'], ['gb18030', 'zh zh-hans'], ['big5', 'zh-hant'], ['euc-kr', 'ko'],
].flatMap(([charsets, languages]) => languages.split(' ').map(language => [language, charsets.split(' ')])))

function decode(bytes: Uint8Array, charset: string, strict = true) {
  try { return new TextDecoder(charset, { fatal: strict }).decode(bytes) } catch { return null }
}

/** UTF-16 leaves a zero beside nearly every plain letter, line break and digit. */
function utf16(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  const zeros = [0, 0], length = Math.min(bytes.length, 2000)
  for (let index = 0; index < length; index++) if (bytes[index] === 0) zeros[index % 2]++
  return zeros[1] > length / 8 && zeros[1] > zeros[0] * 4 ? 'utf-16le' : zeros[0] > length / 8 && zeros[0] > zeros[1] * 4 ? 'utf-16be' : null
}

/** Reads a subtitle file that may say what its letters are, or leave it to be worked out. */
export function decodeSubtitles(bytes: Uint8Array, contentType: string | null, language: string) {
  const wide = utf16(bytes)
  if (wide) return decode(bytes, wide, false) ?? ''
  // Text in another charset is almost never also valid UTF-8, so this outranks a server's guess.
  const plain = decode(bytes, 'utf-8')
  if (plain !== null) return plain
  const code = normalizeLanguage(language), usual = legacy[code] ?? legacy[code.split('-')[0]] ?? []
  const stated = /charset\s*=\s*"?([\w-]+)/i.exec(contentType ?? '')?.[1].toLowerCase()
  // Servers call any text these, whatever it is.
  const vague = !stated || /^(utf-?8|us-ascii|iso-8859-1|latin1|windows-1252)$/.test(stated)
  for (const charset of [...(vague ? [] : [stated]), ...usual]) {
    const text = decode(bytes, charset)
    if (text !== null) return text
  }
  return decode(bytes, usual[0] ?? 'windows-1252', false) ?? ''
}
