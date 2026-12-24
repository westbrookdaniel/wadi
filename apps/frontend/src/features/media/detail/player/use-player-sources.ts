import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { addonsQuery } from '@/api/queries'
import { useAppStore } from '@/store/app-store'
import type { AutoPlaybackSettings } from '@/store/auto-playback'
import { useSourceHistory } from '@/store/source-history'
import { streamAddon } from '../addon-name'
import { rankStreams } from '../auto-pick'
import { localFailure, recoveryLine } from '../provider-status'
import { parseStreamMetadata } from '../stream-metadata'
import type { PlayableStream, PlaybackTarget } from '../types'
import { useSourceRanking } from '../use-source-ranking'
import { useStreams } from '../use-streams'
import type { PlayerState } from './state'
import { useSourceLearning } from './use-source-learning'
import { useSourceRecovery } from './use-source-recovery'

const resolutionOf = (stream: PlayableStream) => parseStreamMetadata(stream).resolution.value

/** The other sources for what is playing, changing to one of them, and what happens when this one fails. */
export function usePlayerSources({ stream, target, state, settings, enabled, open, listed, resume, onSwitch, onRetry }: {
  stream: PlayableStream
  target: PlaybackTarget
  state: PlayerState
  settings: AutoPlaybackSettings
  /** Nothing is looked for, or tried by itself, until this. */
  enabled: boolean
  /** The viewer is choosing one, so none is tried by itself. */
  open: boolean
  /** Something else shows what other sources have. */
  listed: boolean
  resume: { ready: boolean; savedPosition: number }
  onSwitch: (stream: PlayableStream, position: number, playing: boolean) => void
  /** Plays the same source again. */
  onRetry: (position: number) => void
}) {
  const { url } = stream
  const profileId = useAppStore(state => state.activeProfileId)
  const addons = useQuery(addonsQuery())
  const context = useSourceRanking(target)
  const rememberFamily = useSourceHistory(history => history.rememberFamily)
  const setFamilyChoice = useSourceHistory(history => history.setFamilyChoice)
  const keepFamily = context.preferBingeGroup ?? settings.preferBingeGroup
  const [quality, setQuality] = useState<number | null>(null)
  const [needed, setNeeded] = useState(false)
  const list = useStreams(target.mediaType, target.videoId ?? target.mediaId, enabled && (settings.autoRecover || open || listed || needed))
  const ranked = useMemo(() => rankStreams(list.data, settings, context), [list.data, settings, context])
  const eligible = useMemo(() => ranked.filter(row => row.eligible).map(row => row.stream), [ranked])
  const candidates = useMemo(() => eligible.filter(candidate => quality === null || resolutionOf(candidate) === quality), [eligible, quality])
  // Two addons can give the same link under different names.
  const described = list.data.includes(stream) ? stream : list.data.find(candidate => candidate.url === url) ?? stream

  const switchTo = (next: PlayableStream, position: number, playing: boolean) => {
    if (!next.url || next.url === url) return
    if (keepFamily) rememberFamily(profileId, target, next)
    onSwitch(next, position, playing)
  }
  const onFailure = useSourceLearning({ profileId, stream, target, state, settings, keepFamily })
  const episodeKey = `${profileId}:${target.mediaType}:${target.mediaId}:${target.videoId}`
  const another = candidates.some(candidate => candidate.url && candidate.url !== url)
  const canRecover = enabled && settings.autoRecover && resume.ready
  const alternativesReady = list.isSuccess && (another || !list.isFetching)
  const recovery = useSourceRecovery({
    episodeKey, source: stream, state, candidates, enabled: canRecover && alternativesReady && !open,
    attempts: settings.recoveryAttempts, timeoutSeconds: settings.startupTimeoutSeconds,
    savedPosition: resume.savedPosition, onSwitch: switchTo, onFailure,
  })

  const local = Boolean(localFailure(state.error ?? ''))
  const recovering = state.status === 'error' && !local && canRecover && !recovery.exhausted && (alternativesReady || list.isFetching)
  const failed = Boolean(state.error) && !recovering
  if (failed && !needed) setNeeded(true)
  // Opening ends at the first frame of an episode. Any later wait keeps the video on screen.
  const [shownEpisode, setShownEpisode] = useState<string | null>(null)
  if (state.hasFrame && state.sourceUrl === url && shownEpisode !== episodeKey) setShownEpisode(episodeKey)
  const shown = shownEpisode === episodeKey
  const phase = failed ? 'failed' as const : url && !shown ? 'opening' as const : recovering || !state.hasFrame ? 'waiting' as const : 'playing' as const

  const { switching, failures, exhausted, notice } = recovery
  /** Plays one the viewer picked. Recovery stays with `quality` from then on. */
  const choose = (next: PlayableStream, quality: number | null = null, playing = recovery.getPlaying()) => {
    setQuality(quality)
    switchTo(next, recovery.getPosition(), playing)
  }
  return {
    list, ranked, described, phase, failures, exhausted, notice, quality, choose, episodeKey,
    /** This episode has had a picture. */
    shown,
    /** What recovery is doing, for the opening and waiting screens. */
    message: switching && !exhausted
      ? recoveryLine(switching.reason, streamAddon(addons.data, switching.from).name, streamAddon(addons.data, switching.to).name)
      : notice,
    tried: failures.length && !local ? failures : [{ stream: described, reason: state.error ?? '' }],
    untried: failed ? eligible.filter(candidate => candidate.url && candidate.url !== url && !failures.some(item => item.url === candidate.url)).slice(0, 3) : [],
    chooseQuality(resolution: number | null) {
      const next = eligible.find(candidate => resolution === null || resolutionOf(candidate) === resolution)
      if (next) choose(next, resolution)
    },
    chooseSmaller: (next: PlayableStream) => choose(next, resolutionOf(next)),
    tryAnother: another ? () => { recovery.tryAnother() } : undefined,
    retry() { if (!recovery.startOver()) onRetry(recovery.getPosition()) },
    /** Null when this source doesn't say which release it is. */
    keepRelease: target.mediaType === 'series' && parseStreamMetadata(described).bingeGroup.value ? keepFamily : null,
    setKeepRelease(keep: boolean) {
      setFamilyChoice(profileId, target, keep)
      if (keep) rememberFamily(profileId, target, stream)
    },
  }
}
