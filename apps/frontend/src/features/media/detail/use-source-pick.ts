import { useEffect, useMemo, useState } from 'react'
import { usePlaybackDefaults } from '@/store/use-playback-defaults'
import { patience, patienceFor, rankStreams } from './auto-pick'
import type { PlaybackTarget } from './types'
import { useSourceRanking } from './use-source-ranking'
import type { Sources } from './use-streams'

/**
 * Ranks every source, and settles on the one Wadi would start: as soon as it is good enough, or once every addon
 * has answered. It never opens a link, and once settled it stays with its choice while that is still there.
 */
export function useSourcePick(sources: Pick<Sources, 'data' | 'isSearching'>, target?: PlaybackTarget) {
  const { settings, ready } = usePlaybackDefaults()
  const context = useSourceRanking(target)
  const ranked = useMemo(() => rankStreams(sources.data, settings, context), [sources.data, settings, context])
  const video = target ? `${target.mediaType}:${target.mediaId}:${target.videoId}` : ''
  const [state, setState] = useState({ video, waited: 0, chosen: '' })
  const { waited, chosen } = state.video === video ? state : { waited: 0, chosen: '' }
  const best = ready ? ranked.find(row => row.eligible) : undefined
  const pick = ranked.find(row => row.eligible && row.key === chosen)
    ?? (best && (!sources.isSearching || waited >= patienceFor(best, settings, context)) ? best : undefined)
  if (state.video !== video || pick && pick.key !== chosen) setState({ video, waited, chosen: pick?.key ?? '' })

  const waiting = Boolean(best) && !pick
  useEffect(() => {
    if (!waiting) return
    const timers = [patience.usual, patience.poor].map(time => setTimeout(() => setState(current => ({ ...current, waited: time })), time))
    return () => timers.forEach(clearTimeout)
  }, [video, waiting])
  return { settings, ranked, pick, deciding: !pick && (!ready || sources.isSearching) }
}
