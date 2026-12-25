import { z } from 'zod'
import type { AutoPlaybackSettings } from '@/store/auto-playback'
import type { PlayableStream, Episode } from './types'
import { isAutomatic, saysHowItStarts, startState } from './starts-right-away'
import { parseStreamMetadata, type StreamMetadata } from './stream-metadata'

export function isDirectStream(stream: PlayableStream) {
  try { return ['http:', 'https:'].includes(new URL(stream.url ?? '').protocol) } catch { return false }
}
export type RankingContext = {
  preferBingeGroup?: boolean
  bingeGroup?: string | null
  desktop?: boolean
  reliability?: (stream: PlayableStream) => number
}
export type RankedSource = ReturnType<typeof rankStreams>[number]
export function rankStreams(streams: PlayableStream[], settings: AutoPlaybackSettings, context: RankingContext = {}) {
  const only = settings.cachedMode === 'only', automatic = isAutomatic(settings.cachedIndicator)
  // Some addons never say how a source starts. Leaving all of theirs out would look like finding nothing.
  const speaks = only && automatic ? new Set(streams.filter(saysHowItStarts).map(stream => stream.addon_id)) : null
  const excluded = settings.excludedWords.split(',').map(word => word.trim().toLowerCase()).filter(Boolean)
  const seen = new Map<string, number>()
  return streams.map((stream, index) => {
    // The same source keeps its key when slower addons answer or its link is made anew.
    const words = [stream.addon_id, stream.name, stream.title, stream.description, stream.behaviorHints?.filename].join('|')
    const copy = seen.get(words) ?? 0
    seen.set(words, copy + 1)
    const metadata = parseStreamMetadata(stream)
    const resolution = metadata.resolution.value
    const size = metadata.sizeBytes.value
    const raw = Object.values(metadata.raw).filter(Boolean).join(' ').toLowerCase()
    const direct = isDirectStream(stream)
    const start = direct ? startState(stream, settings.cachedIndicator) : 'unknown'
    const allowed = (resolution === null ? settings.allowUnknown : resolution <= settings.maxResolution)
      && (!settings.maxSizeGB || (size === null ? settings.allowUnknown : size <= settings.maxSizeGB * 1e9))
      && (settings.allowHdr || metadata.hdr.value === 'SDR' || metadata.hdr.value === null && settings.allowUnknown)
      && (!settings.excludeCam || metadata.sourceQuality.value !== 'CAM')
      && !excluded.some(word => raw.includes(word))
    const startsWell = !only || start === 'ready' || start === 'unknown' && Boolean(speaks) && !speaks?.has(stream.addon_id)
    let score = 0
    if (resolution !== null) score += settings.qualityWeight * Math.max(0, 1 - Math.abs(resolution - settings.preferredResolution) / 2160)
    if (size !== null) score += settings.sizeWeight / (1 + size / 1e9)
    if (settings.codec !== 'any' && metadata.codec.value === settings.codec) score += 25
    if (settings.language !== 'any' && speaksLanguage(metadata, settings.language)) score += 35
    const preferredAddon = Boolean(settings.preferredAddon) && stream.addon_id === settings.preferredAddon
    if (preferredAddon) score += 40
    const sameRelease = (context.preferBingeGroup ?? settings.preferBingeGroup) && Boolean(context.bingeGroup) && metadata.bingeGroup.value === context.bingeGroup
    if (sameRelease) score += 60
    if (settings.preferCompatible && context.desktop === false && metadata.codec.value === 'H.264') score += 20
    const reliability = settings.learnSourceReliability && context.reliability ? context.reliability(stream) : 0
    score += reliability
    return {
      key: `${words}|${copy}`, stream, index, score, start, sameRelease, preferredAddon, reliability,
      /** Wadi may start this by itself. */
      eligible: direct && allowed && startsWell,
      /** Kept out by a rule. One that only has to download first is not: it has a place of its own. */
      hidden: direct && (!allowed || !startsWell && start !== 'download'),
    }
  }).sort((a, b) => Number(b.eligible) - Number(a.eligible)
    || Number(a.start === 'download') - Number(b.start === 'download')
    || (settings.cachedMode === 'any' ? 0 : Number(b.start === 'ready') - Number(a.start === 'ready'))
    || b.score - a.score || Number(b.start === 'ready') - Number(a.start === 'ready') || a.index - b.index)
}

/** How long a choice waits for slower addons, counted from when there was one to make. */
export const patience = { none: 0, usual: 4000, poor: 12_000 }
/**
 * Nothing slower could improve on a ready source with everything asked for. One that falls well short waits for
 * every addon, which the server gives ten seconds each. The rest wait a moment.
 */
export function patienceFor({ stream, start, sameRelease, preferredAddon, reliability }: RankedSource, settings: AutoPlaybackSettings, context: RankingContext = {}) {
  const metadata = parseStreamMetadata(stream), resolution = metadata.resolution.value
  const wanted = Math.min(settings.preferredResolution, settings.maxResolution)
  const language = settings.language === 'any' || speaksLanguage(metadata, settings.language)
  const keepsRelease = (context.preferBingeGroup ?? settings.preferBingeGroup) && Boolean(context.bingeGroup)
  if (start === 'ready' && resolution === wanted && language && reliability >= 0 && (settings.codec === 'any' || metadata.codec.value === settings.codec)
    && (!settings.preferredAddon || preferredAddon) && (!keepsRelease || sameRelease)) return patience.none
  const poor = start === 'download' || settings.cachedMode !== 'any' && start !== 'ready'
    || resolution !== null && resolution < wanted / 2 || !language && metadata.languages.value !== null || metadata.sourceQuality.value === 'CAM'
  return poor ? patience.poor : patience.usual
}

export function speaksLanguage(metadata: StreamMetadata, language: string) {
  return Boolean(metadata.languages.value?.some(spoken => normalizeLanguage(spoken) === language || spoken.startsWith(language + '-')))
}

/** A day or a moment. Some addons leave out the seconds. */
const releaseSchema = z.union([z.iso.date(), z.iso.datetime({ offset: true }), z.iso.datetime({ offset: true, precision: -1 })])

export function nextReleasedEpisode(episodes: Episode[], currentId: string | null, now = Date.now()) {
  const ordered = episodes.filter(episode => episode.season !== null && episode.season > 0 && episode.episode !== null)
    .sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0))
  const currentIndex = ordered.findIndex(episode => episode.id === currentId || Boolean(currentId && episode.videoIds?.includes(currentId)))
  if (currentIndex < 0) return null
  const next = ordered[currentIndex + 1]
  if (!next || next.releaseConflicting || !next.released) return null
  if (!releaseSchema.safeParse(next.released).success) return null
  const timestamp = Date.parse(next.released)
  const releasedAt = timestamp + (/^\d{4}-\d{2}-\d{2}$/.test(next.released) ? 86400000 : 0)
  return Number.isFinite(releasedAt) && releasedAt <= now ? next : null
}

function normalizeLanguage(language: string) {
  const aliases: Record<string, string> = { eng: 'en', spa: 'es', fra: 'fr', fre: 'fr', deu: 'de', ger: 'de', jpn: 'ja', hin: 'hi', ita: 'it' }
  return aliases[language] ?? language
}
