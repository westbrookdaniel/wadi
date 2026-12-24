import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Episode, PlaybackTarget, PlayableStream } from '../types'
import { useSourcePick } from '../use-source-pick'
import { useStreams } from '../use-streams'

/** Moving to another episode: the list, the one picked in it, and a source for that one. */
export function useEpisodeChange({ target, episodes, automatic, onChange }: {
  target: PlaybackTarget
  episodes: Episode[] | undefined
  /** Start the best source without asking. */
  automatic: boolean
  onChange: (stream: PlayableStream, target: PlaybackTarget) => void
}) {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<Episode | null>(null)
  const pendingTarget = useMemo<PlaybackTarget | undefined>(() => pending ? {
    ...target, videoId: pending.id, seriesEpisodes: episodes,
    episodeContext: { season: pending.season, episode: pending.episode, title: pending.title },
  } : undefined, [target, pending, episodes])
  const sources = useStreams(target.mediaType, pending?.id ?? '', Boolean(pending))
  const { pick } = useSourcePick(sources, pendingTarget)
  const play = useCallback((stream: PlayableStream) => {
    if (!pendingTarget) return
    onChange(stream, pendingTarget)
    setPending(null)
    setOpen(false)
  }, [pendingTarget, onChange])
  useEffect(() => {
    // Settling on a source moves the external player and its episode on together.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (pick && automatic) play(pick.stream)
  }, [pick, automatic, play])
  return {
    open, pending, pendingTarget, sources, play,
    finding: sources.isSearching || Boolean(pick),
    onOpenChange(next: boolean) { setOpen(next); if (!next) setPending(null) },
    /** Shows the list, looking for a source for `episode` when there is one. */
    start(episode: Episode) { setPending(episode); setOpen(true) },
  }
}
