import { useCallback, useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAppStore } from '@/store/app-store'
import type { AutoPlaybackSettings } from '@/store/auto-playback'
import type { Episode, PlaybackTarget } from '../types'
import { prefetchStreams } from '../use-streams'
import type { PlayerState } from './state'
import { shouldAsk } from './still-watching'
import { useEpisodeAutoplay } from './use-episode-autoplay'

/** Offers the next episode near the end of this one, with its sources looked up shortly before. Returns what to call at the very end. */
export function useNextEpisode({ target, next, settings, enabled, state, speed, onPrompt }: {
  target: PlaybackTarget
  next: Episode | null
  settings: AutoPlaybackSettings
  enabled: boolean
  state: PlayerState
  speed: number
  /** `ask` when nobody has touched anything for a long time. Has to stay the same between renders. */
  onPrompt: (next: Episode, ask: boolean) => void
}) {
  const profileId = useAppStore(state => state.activeProfileId)
  const queryClient = useQueryClient()
  const { mediaType } = target, { currentTime, duration } = state
  const offers = enabled && settings.autoplayNext && next !== null
  const prefetched = useRef<string | null>(null)
  useEffect(() => {
    if (!offers || !settings.prefetchNext) return
    if (duration <= 0 || currentTime < Math.max(duration / 2, duration - Math.max(120, settings.nextEpisodeLeadSeconds + settings.countdownSeconds))) return
    if (shouldAsk(settings, (duration - currentTime) / speed + settings.countdownSeconds)) return
    const key = `${profileId}:${mediaType}:${next.id}`
    if (prefetched.current === key) return
    prefetched.current = key
    void prefetchStreams(queryClient, mediaType, next.id).catch(() => { /* The episode picker exposes discovery errors and retry. */ })
  }, [offers, settings, next, duration, currentTime, speed, queryClient, mediaType, profileId])
  // The countdown is part of the wait, since the next episode starts when it ends.
  const willAsk = useCallback(() => shouldAsk(settings, settings.countdownSeconds), [settings])
  const prompt = useCallback(() => { if (next) onPrompt(next, willAsk()) }, [next, onPrompt, willAsk])
  return useEpisodeAutoplay({
    episodeKey: `${mediaType}:${target.mediaId}:${target.videoId}`,
    enabled: offers, playing: state.status === 'ready' && state.playing, currentTime, duration,
    leadSeconds: settings.nextEpisodeLeadSeconds, waitForEnd: willAsk, onPrompt: prompt,
  })
}
