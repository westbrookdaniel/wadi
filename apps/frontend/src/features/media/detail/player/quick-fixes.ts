import { speaksLanguage, type RankedSource } from '../auto-pick'
import { sourceFacts } from '../source-facts'
import { parseStreamMetadata, pictureFacts, resolutionLabel } from '../stream-metadata'
import type { PlayableStream } from '../types'
import { languageName } from './subtitle-utils'

type Fix = { stream: PlayableStream; becomes: string }

/** What to change to for the usual complaints. Nothing is offered unless a source is known to differ in that way. */
export function quickFixes(ranked: RankedSource[], playing: PlayableStream, language: string, failed: Array<string | undefined> = []): { buffering?: Fix; language?: Fix; subtitles?: Fix } {
  const now = parseStreamMetadata(playing)
  const others = ranked.filter(row => row.eligible && row.start !== 'download' && row.stream.url !== playing.url && !failed.includes(row.stream.url))
    .map(({ stream }) => ({ stream, metadata: parseStreamMetadata(stream) }))
  const size = now.sizeBytes.value, resolution = now.resolution.value

  // A little smaller would buffer just the same.
  const lighter = others.find(({ metadata: { sizeBytes, resolution: other } }) => !(other.value && resolution && other.value > resolution)
    && (size && sizeBytes.value ? sizeBytes.value <= size * .7 : Boolean(other.value && resolution && other.value < resolution)))

  const spoken = now.languages.value
  const only = (languages: string[] | null) => languages?.length === 1
  const speaking = others.filter(({ metadata }) => speaksLanguage(metadata, language))
  // A source with the language already has it as a sound track, unless there is one with nothing else in it.
  const right = speaksLanguage(now, language) ? only(spoken) ? undefined : speaking.find(({ metadata }) => only(metadata.languages.value))
    : speaking.find(({ metadata }) => only(metadata.languages.value)) ?? speaking[0]

  const differs = ({ metadata }: typeof others[number]) => (['releaseGroup', 'sourceQuality', 'bingeGroup'] as const)
    .some(key => now[key].value && metadata[key].value && now[key].value.toLowerCase() !== metadata[key].value.toLowerCase())
  const release = others.find(other => differs(other) && other.metadata.resolution.value === resolution) ?? others.find(differs)

  const label = (stream: PlayableStream, ...rest: Array<string | null | undefined>) => {
    const value = parseStreamMetadata(stream).resolution.value
    return [value && resolutionLabel(value), ...rest].filter(Boolean).join(', ')
  }
  return {
    buffering: lighter && { stream: lighter.stream, becomes: label(lighter.stream, sourceFacts(lighter.stream).size) },
    language: right && { stream: right.stream, becomes: label(right.stream, `${languageName(language)}${only(right.metadata.languages.value) ? ' only' : ''}`) },
    subtitles: release && { stream: release.stream, becomes: label(release.stream, pictureFacts(release.stream).quality !== pictureFacts(playing).quality && pictureFacts(release.stream).quality || 'different release') },
  }
}
