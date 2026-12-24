import { speaksLanguage, type RankedSource } from '../auto-pick'
import { sourceFacts } from '../source-facts'
import { parseStreamMetadata, pictureFacts, resolutionLabel } from '../stream-metadata'
import type { PlayableStream } from '../types'
import { languageName } from './subtitle-utils'

const isDolby = (sound: string | null) => sound === 'AC3' || sound === 'EAC3'
/** How likely sound is to play: 0 plays everywhere, 2 is mostly for home cinemas. Unknown sits between. Few browsers have Dolby Digital. */
const soundRank = (sound: string | null, dolby: boolean) => !sound ? 1.5 : ['AAC', 'FLAC'].includes(sound) ? 0 : dolby && isDolby(sound) ? 1 : 2
const playsDolby = () => ['ac-3', 'ec-3'].some(codec => document.createElement('video').canPlayType(`audio/mp4; codecs="${codec}"`))

type Fix = { stream: PlayableStream; becomes: string }

const soundName: Record<string, string> = { AAC: 'AAC sound', FLAC: 'FLAC sound', AC3: 'Dolby Digital', EAC3: 'Dolby Digital Plus' }

/** What to change to for the usual complaints. Nothing is offered unless a source is known to differ in that way. `silent` means this device can't play the sound, so one that doesn't name its sound is worth a try. */
export function quickFixes(ranked: RankedSource[], playing: PlayableStream, language: string, failed: Array<string | undefined> = [], silent = false): { buffering?: Fix; language?: Fix; subtitles?: Fix; sound?: Fix } {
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

  const dolby = !silent || !isDolby(now.audio.value) && playsDolby(), heard = soundRank(now.audio.value, dolby)
  // Not in exchange for a language they can't follow.
  const audible = others.filter(({ metadata }) => !speaksLanguage(now, language) || !metadata.languages.value || speaksLanguage(metadata, language))
    .map(other => ({ ...other, rank: soundRank(other.metadata.audio.value, dolby) }))
  const easier = audible.filter(({ metadata, rank }) => rank < heard && (silent || metadata.audio.value)).sort((a, b) => a.rank - b.rank)[0]
  // Silence from sound that plays everywhere is the file's own fault, so another release will do, but never one with sound that is harder to play.
  const sound = easier ?? (heard === 0 || silent && heard < 2 ? audible.find(other => differs(other) && other.rank < 2) : undefined)

  const label = (stream: PlayableStream, ...rest: Array<string | null | undefined>) => {
    const value = parseStreamMetadata(stream).resolution.value
    return [value && resolutionLabel(value), ...rest].filter(Boolean).join(', ')
  }
  return {
    sound: sound && { stream: sound.stream, becomes: label(sound.stream, easier ? soundName[sound.metadata.audio.value ?? ''] ?? 'sound not listed' : 'different release') },
    buffering: lighter && { stream: lighter.stream, becomes: label(lighter.stream, sourceFacts(lighter.stream).size) },
    language: right && { stream: right.stream, becomes: label(right.stream, `${languageName(language)}${only(right.metadata.languages.value) ? ' only' : ''}`) },
    subtitles: release && { stream: release.stream, becomes: label(release.stream, pictureFacts(release.stream).quality !== pictureFacts(playing).quality && pictureFacts(release.stream).quality || 'different release') },
  }
}
