import { languageName } from './player/subtitle-utils'
import { parseStreamMetadata, pictureFacts } from './stream-metadata'
import type { PlayableStream } from './types'

/** A source in a person's words. `whole` says the resolution too, for one that isn't under its own heading. */
export function sourceFacts(stream: PlayableStream, addonName?: string, whole = true) {
  const { resolution, range, quality, codec } = pictureFacts(stream)
  const { audio, audioChannels, languages, sizeBytes, releaseGroup } = parseStreamMetadata(stream)
  const newer = codec === 'HEVC' || codec === 'AV1' ? codec : null
  const [title, extra] = !quality && !range && !(whole && resolution) ? [releaseGroup.value ?? ownTitle(stream, addonName) ?? codec ?? resolution ?? addonName ?? 'Source', null]
    : whole ? [[resolution, range ?? quality].filter(Boolean).join(' '), range ? quality : newer]
    : quality ? [quality, range ?? newer] : [range ?? '', newer]
  // Plain stereo or surround is what people know it by. The better formats go by name.
  const format = audio.value && !['EAC3', 'AC3', 'AAC'].includes(audio.value) ? audio.value : null
  const sound = [format, audioChannels.value === '2.0' ? 'Stereo' : audioChannels.value].filter(Boolean).join(' ') || null
  const names = [...new Set(languages.value?.map(languageName))].filter(name => name !== 'Unknown language')
  const bytes = sizeBytes.value
  return {
    title, extra, sound,
    languages: names.length ? names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2}` : '') : null,
    size: bytes ? bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB` : null,
  }
}

/** The addon's own words without its decoration, for when they hold nothing Wadi can put more plainly. */
export function ownTitle(stream: PlayableStream, addonName = '') {
  const { title, description, name, filename } = parseStreamMetadata(stream).raw
  for (const text of [title, description, name, filename]) {
    const lines = (text ?? '').split('\n').flatMap(line => {
      // Links, which can be private, service tags, emoji and flags, then figures that a row shows for itself or nobody chooses by.
      const words = line.replace(/https?:\/\/\S+/gi, ' ').replace(/(?:👤|👥|🌱|⚙|🔎|🔍|🔗|📹|🔊|⭐|🏷|🧑\u200D💻)\uFE0F?[^\p{Extended_Pictographic}]*/gu, ' ').replace(/\[[^\]]{0,14}(?:\+|⚡|⬇|download|cached)[^[\]]*\]/giu, ' ').replace(/\p{Extended_Pictographic}|\p{So}|\uFE0F|\u200D/gu, ' ')
      const spaced = /\S\s+\S/.test(words) ? words : words.replace(/\.(?:mkv|mp4|avi|webm|m?ts)\s*$/i, '').replace(/[._]+/g, ' ').replace(/(?<!\d)([257]) ([01])(?!\d)/g, '$1.$2')
      const kept = spaced.replace(/\.(?:mkv|mp4|avi|webm|m?ts)\b/gi, '').replace(/\b\d+(?:[.,]\d+)?\s*(?:[kmgt]i?b(?:\/s)?|seed(?:er)?s?|peers?)\b/gi, ' ')
        // Addons sign the name, not the title.
        .replace(text === name ? addonName : '', ' ').replace(/\|{2,}/g, '|').replace(/\s+/g, ' ').replace(/^[\s|•·:,/-]+|[\s|•·:,/-]+$/g, '')
      return /\p{L}{2}/u.test(kept) ? [kept] : []
    })
    if (lines.length) return lines.slice(0, 2).join(' · ').slice(0, 200)
  }
  return null
}

/** Something extra for each source whose row would otherwise read just like another's: who released it, where it is from, or as a last resort its own words or number.
 *  `whole` is for the rows that say their resolution, as in `sourceFacts`. */
export function tellApart(streams: PlayableStream[], whole: (stream: PlayableStream) => boolean = () => false) {
  const alike = new Map<string, PlayableStream[]>()
  for (const stream of streams) {
    const words = JSON.stringify([stream.addon_id, parseStreamMetadata(stream).resolution.value, sourceFacts(stream, undefined, whole(stream))]), same = alike.get(words)
    if (same) same.push(stream)
    else alike.set(words, [stream])
  }
  const extra = new Map<PlayableStream, string>()
  for (const same of alike.values()) {
    if (same.length < 2) continue
    const uses = new Map<string, number>()
    const known = same.map(stream => {
      const { releaseGroup, site } = parseStreamMetadata(stream), { title } = sourceFacts(stream, undefined, whole(stream))
      // Not what the row already says.
      const names = [...new Set([releaseGroup.value, site.value])].filter(name => name !== null && name !== title)
      const own = names.length ? null : ownTitle(stream)
      for (const name of new Set([...names, own])) if (name) uses.set(name, (uses.get(name) ?? 0) + 1)
      return { names, own }
    })
    const once = (name: string | null) => name !== null && uses.get(name) === 1
    // Two from one place may read the same. Their file names usually only differ past the end of the line, and are behind the details button.
    same.forEach((stream, index) => {
      const { names, own } = known[index]
      extra.set(stream, names.find(once) ?? (names.join(', ') || (once(own) ? own! : `No. ${index + 1}`)))
    })
  }
  return extra
}
