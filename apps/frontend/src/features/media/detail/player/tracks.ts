import type { SubtitleInfo } from '@/api/types'
import type { PlayableStream } from '../types'
import type { PlayerState, WatchLines } from './state'
import { languageCloseness, languageName, normalizeLanguage } from './subtitle-utils'

export type SubtitleKind = 'full' | 'signs' | 'hearing' | 'commentary'
export type AudioKind = 'main' | 'commentary' | 'description'
export type AudioTrack = PlayerState['audioTracks'][number]
export type SubtitleTrack = {
  id: string
  language: string
  kind: SubtitleKind
  url: string
  /** Null for one inside the video file. */
  from: string | null
  /** Still being read out of the video while it plays, so it gains lines over time. */
  growing?: boolean
  /** Where its lines come from when the player has them. The link is only a name then. */
  watch?: WatchLines
}
/** What someone asked for. The id only means something for the file it came from. */
export type SubtitleChoice = { id: string | null; language: string | null; kind?: SubtitleKind }
export type AudioChoice = { id: string | null; source: string | null; language: string | null; kind: AudioKind }

const hearing = /\b(SDH|sdh|CC|HoH|HOH|HI|[Hh]earing|[Cc]losed [Cc]aptions?)\b/

function subtitleKind(label: string, forced = false): SubtitleKind {
  if (/\bcommentary\b/i.test(label)) return 'commentary'
  // Many files only say this in the name, such as "Signs & Songs" beside "Full subtitles".
  if (forced || /\b(forced|signs?|songs?)\b/i.test(label) && !/\b(full|dialogue|dialog)\b/i.test(label)) return 'signs'
  return hearing.test(label) ? 'hearing' : 'full'
}
export function audioKind(track: AudioTrack): AudioKind {
  if (track.kind) return track.kind
  return /\bcommentary\b/i.test(track.label) ? 'commentary' : /\b(audio descri\w*|descriptive|described|visually impaired)\b/i.test(track.label) ? 'description' : 'main'
}

/** Short, and says nothing about the link it came from. */
export function shortHash(text: string) {
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    a = Math.imul(a ^ code, 2654435761)
    b = Math.imul(b ^ code, 1597334677)
  }
  a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909)
  b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909)
  return ((b >>> 0) * 0x200000 + (a >>> 11)).toString(36)
}

/** The same for one file however its link changes, when the source describes the file. */
export function sourceKey({ url, behaviorHints: hints }: PlayableStream) {
  return shortHash(hints?.videoHash ? `hash ${hints.videoHash}` : hints?.filename && hints.videoSize ? `file ${hints.filename} ${hints.videoSize}` : `link ${url ?? ''}`)
}

/** Every subtitle track that can be shown, the video file's own first because they always fit its timing. */
export function subtitleTracks(inFile: PlayerState['subtitleTracks'], withSource: SubtitleInfo[] | undefined, fromAddons: SubtitleInfo[] | undefined, addonName: (id: string) => string | undefined): SubtitleTrack[] {
  const tracks: SubtitleTrack[] = (inFile ?? []).flatMap(track => track.url
    ? [{ id: `file-${track.id}`, language: track.language || 'und', kind: track.hearing && !track.forced ? 'hearing' : subtitleKind(track.label, track.forced), url: track.url, from: null, growing: true, ...track.watch && { watch: track.watch } }] : [])
  const urls = new Set<string>(), ids = new Set(tracks.map(track => track.id))
  const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
  const add = (info: SubtitleInfo, from: string) => {
    const url = text(info.url)
    if (!/^https?:/i.test(url) || urls.has(url)) return
    urls.add(url)
    // Some addons use the link itself, which can be private and is saved with the choice.
    let id = text(info.id)
    if (!id || id.includes('://')) id = `link-${shortHash(url)}`
    // Two addons can use the same id for different files.
    if (ids.has(id)) id = `${id}-${shortHash(url)}`
    ids.add(id)
    tracks.push({ id, language: text(info.lang) || 'und', kind: subtitleKind([/[([].*/.exec(text(info.lang))?.[0], info.label, info.title, info.name].map(text).join(' ')), url, from })
  }
  for (const info of withSource ?? []) add(info, 'With this source')
  for (const info of fromAddons ?? []) add(info, addonName(text(info.addon_id)) ?? 'Addon')
  return tracks
}

/** Kinds that can stand in for the one asked for, best first. */
const standIns: Record<SubtitleKind, SubtitleKind[]> = { full: ['full', 'hearing'], hearing: ['hearing', 'full'], signs: ['signs'], commentary: ['commentary', 'full', 'hearing'] }

/** The tracks that would do for a language, best first. */
export function subtitlesIn(tracks: SubtitleTrack[], language: string, kind: SubtitleKind = 'full') {
  const kinds = standIns[kind]
  const rank = (track: SubtitleTrack) => kinds.indexOf(track.kind) - 10 * languageCloseness(track.language, language)
  return tracks.filter(track => kinds.includes(track.kind) && languageCloseness(track.language, language) > 0).sort((a, b) => rank(a) - rank(b))
}

/** After this many bad files, the next would most likely fail too. */
const patience = 4

/**
 * The one place that decides which subtitles are on.
 * What someone picked for this video comes first, then what they picked for the title, then the language they prefer,
 * then English for a film that isn't in English. Off stays off.
 */
export function chooseSubtitle({ tracks, failed, loading, current, picked, saved, enabled, preferred, audio }: {
  tracks: SubtitleTrack[]
  failed: readonly string[]
  /** Addons are still being asked, so a better track may be on its way. */
  loading: boolean
  current: string | null
  picked?: SubtitleChoice
  saved?: SubtitleChoice
  enabled: boolean
  preferred: string | null
  /** The language being heard, when it is known. */
  audio: string | null
}): { id: string | null; /** The language someone would be reading, had its files worked. */ missing: string | null } {
  const choice = picked ?? saved
  const none = { id: null, missing: null }
  if (picked ? picked.id === null : !enabled || saved?.id === null) return none
  const usable = tracks.filter(track => !failed.includes(track.id))
  const exact = choice?.id ? usable.find(track => track.id === choice.id) : undefined
  // Ids are often only a position in a list, so the language and kind have to agree too.
  if (exact && normalizeLanguage(exact.language) === normalizeLanguage(choice?.language ?? '') && exact.kind === (choice?.kind ?? exact.kind)) return { id: exact.id, missing: null }
  if (loading && choice?.id && !choice.id.startsWith('file-') && !failed.includes(choice.id)) return none
  const spoken = audio && normalizeLanguage(audio), wanted: Array<[language: string, kind?: SubtitleKind]> = []
  if (choice?.language && normalizeLanguage(choice.language) !== 'und') wanted.push([choice.language, choice.kind])
  if (!picked && choice?.kind !== 'signs') {
    if (preferred) wanted.push([preferred])
    if (spoken && spoken !== 'und' && spoken.split('-')[0] !== 'en') wanted.push(['en'])
  }
  let missing = choice?.id && !wanted.length && failed.includes(choice.id) ? 'und' : null
  for (const [language, kind] of wanted) {
    const broken = tracks.filter(track => failed.includes(track.id) && languageCloseness(track.language, language) > 0).length
    const found = broken < patience ? subtitlesIn(usable, language, kind) : []
    // Tracks that arrive later never replace one that is already on.
    if (found.length) return { id: (found.find(track => track.id === current) ?? found[0]).id, missing: null }
    if (broken) missing ??= language
    if (loading) break
  }
  return { id: null, missing }
}

/** The track to play, or null to leave it to the player. */
export function chooseAudio(tracks: AudioTrack[], selected: string | null, choice: AudioChoice, source: string) {
  if (choice.id && choice.source === source && (!tracks.length || tracks.some(track => track.id === choice.id))) return choice.id
  if (!choice.language || normalizeLanguage(choice.language) === 'und') return null
  const { language, kind } = choice
  const best = Math.max(0, ...tracks.map(track => languageCloseness(track.language, language)))
  if (!best) return null
  const spoken = tracks.filter(track => languageCloseness(track.language, language) === best)
  for (const wanted of new Set([kind, 'main'])) {
    const found = spoken.filter(track => audioKind(track) === wanted)
    if (found.length) return (found.find(track => track.id === selected) ?? found[0]).id
  }
  return null
}

export type SubtitleGroup = { name: string; language: string; tracks: Array<SubtitleTrack & { name: string }> }
const kindNames: Record<SubtitleKind, string> = { full: '', signs: ', signs only', hearing: ', hard of hearing', commentary: ', commentary' }
const kinds = Object.keys(kindNames) as SubtitleKind[]

/** One group for each language, with a name for every track that says where it came from. */
export function groupSubtitles(tracks: SubtitleTrack[]): SubtitleGroup[] {
  const groups = new Map<string, SubtitleGroup>()
  for (const track of tracks) {
    const name = languageName(track.language)
    const group = groups.get(name) ?? { name, language: normalizeLanguage(track.language), tracks: [] }
    groups.set(name, group)
    group.tracks.push({ ...track, name: `${track.from ?? 'In this file'}${kindNames[track.kind]}` })
  }
  const order = (track: SubtitleTrack) => track.from === null ? kinds.indexOf(track.kind) : kinds.length
  for (const group of groups.values()) group.tracks = group.tracks.sort((a, b) => order(a) - order(b)).map((track, index, all) => ({ ...track, name: numbered(track.name, all.slice(0, index).map(other => other.name)) }))
  return [...groups.values()].sort((a, b) => Number(a.language === 'und') - Number(b.language === 'und') || a.name.localeCompare(b.name))
}

/** Splits off the languages someone is likely to want, in the order given. */
export function splitLanguages(groups: SubtitleGroup[], wanted: string[]) {
  const first = [...new Set(wanted.flatMap(language => groups.filter(group => languageCloseness(group.language, language) > 0)
    .sort((a, b) => languageCloseness(b.language, language) - languageCloseness(a.language, language))))]
  return { first, rest: groups.filter(group => !first.includes(group)) }
}

/** "Addon", then "Addon 2" and "Addon 3". */
function numbered(name: string, before: string[]) {
  const count = before.filter(other => other === name).length
  return count ? `${name} ${count + 1}` : name
}

const numberOnly = /^(audio|track)?\s*\d*$/i
/** "English" and what sets it apart, such as "5.1, commentary". */
export function describeAudioTracks(tracks: AudioTrack[]) {
  const rows = tracks.map(track => {
    const named = normalizeLanguage(track.language) && normalizeLanguage(track.language) !== 'und'
    const label = track.label.trim(), kind = audioKind(track)
    const channels = track.channels === 1 ? 'Mono' : track.channels === 2 ? 'Stereo' : track.channels === 6 ? '5.1' : track.channels === 8 ? '7.1' : /\b(7\.1|5\.1|stereo|mono)\b/i.exec(label)?.[1].replace(/^./, letter => letter.toUpperCase())
    return { id: track.id, language: named ? languageName(track.language) : numberOnly.test(label) || normalizeLanguage(label) === 'und' ? 'Unknown language' : label, label,
      detail: [channels, kind === 'commentary' ? 'commentary' : kind === 'description' ? 'audio description' : null].filter(Boolean).join(', ').replace(/^./, letter => letter.toUpperCase()) }
  })
  const alike = (row: typeof rows[number]) => rows.filter(other => other.language === row.language && other.detail === row.detail).length > 1
  // The file's own name for a track is often untidy, so it only helps where nothing else tells two apart.
  const told = rows.map(row => {
    const own = row.label.split(' · ').filter(part => normalizeLanguage(part) !== normalizeLanguage(row.language)).join(' ')
    return alike(row) && !numberOnly.test(own) && own.toLowerCase() !== row.detail.toLowerCase() ? { ...row, detail: own } : row
  })
  return told.map(({ id, language, detail }, index) => {
    const before = told.slice(0, index).filter(row => row.language === language && row.detail === detail)
    return detail ? { id, language, detail: numbered(detail, before.map(row => row.detail)) } : { id, language: numbered(language, before.map(row => row.language)), detail }
  })
}
