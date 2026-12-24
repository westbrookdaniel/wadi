import type { RankedSource } from '../auto-pick'
import { sourceFacts } from '../source-facts'
import { parseStreamMetadata, pictureFacts } from '../stream-metadata'
import type { PlayableStream } from '../types'
import { languageCloseness, languageName, normalizeLanguage } from './subtitle-utils'

export type TrackType = 'audio' | 'subtitles'
/** A language this file lacks, and the source to change to for it. */
export type Elsewhere = { /** Null when the source only says it has several. */ language: string | null; name: string; stream: PlayableStream; becomes: string }

/** What a source says it has. Only opening it shows whether that is true. */
function claims(type: TrackType, stream: PlayableStream) {
  const { spokenLanguages, severalLanguages, subtitleLanguages, severalSubtitles } = parseStreamMetadata(stream)
  if (type === 'audio') return { languages: spokenLanguages ?? [], several: severalLanguages }
  return { languages: [...subtitleLanguages, ...(stream.subtitles ?? []).flatMap(({ lang }) => typeof lang === 'string' ? lang : [])], several: severalSubtitles }
}

export const isNamed = (language: string) => languageName(language) !== 'Unknown language'
export const hasLanguage = (languages: string[], wanted: string) => languages.some(language => languageCloseness(language, wanted) > 0)
export const triedKey = (type: TrackType, language: string | null, url: string | undefined) => `${type} ${language} ${url}`
const isCamera = ({ stream }: RankedSource) => parseStreamMetadata(stream).sourceQuality.value === 'CAM'

/** One source for each language that isn't in this file, those in `wanted` first. */
export function elsewhere(type: TrackType, ranked: RankedSource[], { playing, has: inFile, heard, wanted, failed, tried }: {
  playing: PlayableStream
  /** The languages this file has. */
  has: string[]
  /** The language being heard, which subtitles aren't worth losing. */
  heard: string | null
  wanted: string[]
  failed: Array<string | undefined>
  /** Sources that turned out not to have what they said, as `triedKey`. */
  tried: string[]
}): Elsewhere[] {
  // Sound without a name is most likely what the source says it is.
  const has = type === 'subtitles' || inFile.some(isNamed) ? inFile : claims(type, playing).languages
  const found = new Map<string, Elsewhere>()
  const add = (language: string | null, stream: PlayableStream) => {
    const name = language ? languageName(language) : 'Several languages'
    if (found.has(name) || language && !isNamed(language) || tried.includes(triedKey(type, language, stream.url))) return
    const { resolution, quality } = pictureFacts(stream)
    found.set(name, { language, name, stream, becomes: [resolution, quality === 'Camera copy' && quality, sourceFacts(stream).size].filter(Boolean).join(', ') })
  }
  // A camera copy is only worth it for a language nothing better has.
  for (const { stream, eligible, start } of [...ranked].sort((a, b) => Number(isCamera(a)) - Number(isCamera(b)))) {
    if (!eligible || start === 'download' || stream.url === playing.url || failed.includes(stream.url)) continue
    const spoken = claims('audio', stream).languages
    if (type === 'subtitles' && heard && isNamed(heard) && spoken.length && !hasLanguage(spoken, heard)) continue
    const { languages, several } = claims(type, stream)
    for (const language of languages) if (!hasLanguage(has, language)) add(normalizeLanguage(language), stream)
    if (several && !languages.length && new Set(has.map(languageName)).size < 2) add(null, stream)
  }
  const place = ({ language }: Elsewhere) => {
    const index = language ? wanted.findIndex(other => languageCloseness(other, language) > 0) : wanted.length
    return index < 0 ? wanted.length + 1 : index
  }
  return [...found.values()].sort((a, b) => place(a) - place(b) || a.name.localeCompare(b.name))
}
