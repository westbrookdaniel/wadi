import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'

import { findWatchState, watchDataQuery } from '@/api/queries'
import type { WatchState } from '@/api/types'
import { useDeviceStore } from '@/store/device-store'

import { matchesEpisode, watchStates } from './detail/episodes'
import type { PlaybackTarget } from './detail/types'

type Named = { episode: number | null; title: string; overview?: string }

/** Watched, or begun: whoever is in the middle of an episode knows what it looks like. Not knowing counts as not seen. */
export const hasSeen = (state: Pick<WatchState, 'watched' | 'position_seconds'> | undefined) => Boolean(state && (state.watched || state.position_seconds > 0))

/**
 * What Settings → Appearance hides of an episode nobody has seen. Give the first to `Artwork` as `spoiler`, and show
 * the episode that the second gives back: "Episode 5" and no description, or the same one when nothing is hidden.
 */
export function useSpoilers() {
  const choice = useDeviceStore(state => state.spoilers)
  return useMemo(() => ({
    hidesPicture: (seen: boolean | undefined) => choice !== 'off' && !seen,
    hidesTitle: (seen: boolean | undefined) => choice === 'titles' && !seen,
    safe: <T extends Named>(episode: T, seen: boolean | undefined): T => choice === 'titles' && !seen ? { ...episode, title: episode.episode === null ? 'Episode' : `Episode ${episode.episode}`, overview: undefined } : episode,
  }), [choice])
}

/** The title to show for what is playing, or nothing while it is hidden: its number is always beside it. */
export function useShownTitle({ mediaType, mediaId, videoId, channel, episodeContext, seriesEpisodes }: PlaybackTarget) {
  const { hidesTitle } = useSpoilers(), asks = hidesTitle(false) && Boolean(episodeContext) && !channel
  const watch = useQuery({ ...watchDataQuery(mediaType, mediaId), enabled: asks })
  const episode = asks && seriesEpisodes?.find(item => matchesEpisode(item, videoId))
  const state = episode ? watchStates([episode], watch.data?.items).get(episode.id) : findWatchState(watch.data, videoId)
  // A channel has already left out what it hides.
  return asks && !hasSeen(state) ? '' : episodeContext?.title ?? ''
}
