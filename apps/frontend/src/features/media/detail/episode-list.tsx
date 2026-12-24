import { Check, ChevronUp, Circle } from 'lucide-react'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'

import type { WatchState } from '@/api/types'
import { Artwork } from '@/components/artwork'
import { useIsPhone } from '@/hooks/use-media-query'

import { hasSeen, useSpoilers } from '../spoilers'
import { episodeName, episodeStatus, matchesEpisode } from './episodes'
import type { Episode } from './types'
import { useWatchToggle } from './use-watch-toggle'

/** One season. Starts at `startAt`, without moving the page: its own panel is scrolled, or on a phone the ones before it wait behind a button. */
export function EpisodeList({ mediaId, episodes, states, watchReady, usualLength, upTo, startAt, onSelect }: {
  mediaId: string
  episodes: Episode[]
  states: Map<string, WatchState>
  /** Whether what was watched is known, so that it can be changed. */
  watchReady: boolean
  usualLength?: number
  upTo?: string
  startAt?: string
  onSelect: (episode: Episode) => void
}) {
  const phone = useIsPhone(), scroller = useRef<HTMLUListElement>(null)
  // By any of its ids: the joined list of several addons can arrive after the page opened, and may call it something else.
  const start = episodes.findIndex(episode => matchesEpisode(episode, startAt)), first = useRef(episodes[start]?.id), [all, setAll] = useState(false)
  const before = phone && !all && start > 1 ? start : 0
  useLayoutEffect(() => {
    const list = scroller.current, row = first.current && list?.querySelector<HTMLElement>(`[data-episode="${CSS.escape(first.current)}"]`)
    // Two before it stay in view, to say where this is in the season.
    if (list && row) list.scrollTop = row.offsetTop - list.offsetTop - row.offsetHeight * 2
  }, [])
  const wanted = useRef(false)
  useEffect(() => { if (all && wanted.current) { wanted.current = false; scroller.current?.querySelector<HTMLElement>('.episode-main')?.focus({ preventScroll: true }) } }, [all])
  return (
    <ul ref={scroller} className="episode-list" data-lands="">
      {before ? <li><button type="button" className="episode-earlier" aria-label={`Show the ${before} episodes before`} onClick={() => { wanted.current = true; setAll(true) }}><ChevronUp aria-hidden="true" />{episodes[0].episode ?? 1}–{episodes[before - 1].episode ?? before}</button></li> : null}
      {episodes.slice(before).map(episode => <EpisodeRow key={episode.id} mediaId={mediaId} episode={episode} state={states.get(episode.id)} watchReady={watchReady} usualLength={usualLength} current={episode.id === upTo} onSelect={onSelect} />)}
    </ul>
  )
}

const EpisodeRow = memo(function EpisodeRow({ mediaId, episode, state, watchReady, usualLength, current, onSelect }: {
  mediaId: string
  episode: Episode
  state?: WatchState
  watchReady: boolean
  usualLength?: number
  current: boolean
  onSelect: (episode: Episode) => void
}) {
  const toggle = useWatchToggle('series', mediaId, episode.id), spoilers = useSpoilers()
  const { line, progress, watched: seen, soon } = episodeStatus(episode, state, usualLength)
  const watched = toggle.isPending ? toggle.variables : seen, partly = progress !== undefined && !watched
  const known = hasSeen({ watched, position_seconds: state?.position_seconds ?? 0 }), name = episodeName(spoilers.safe(episode, known))
  return (
    <li className="episode" data-episode={episode.id} data-watched={watched || undefined} data-soon={soon || undefined} data-current={current && !soon || undefined}>
      <button type="button" className="episode-main" aria-current={current && !soon || undefined} onClick={() => onSelect(episode)}>
        <span className="episode-picture" aria-hidden="true"><Artwork src={episode.thumbnail} spoiler={spoilers.hidesPicture(known)} className="size-full" />{partly ? <span className="episode-bar"><span style={{ width: `${Math.max(4, progress * 100)}%` }} /></span> : null}</span>
        <span className="episode-words"><span className="episode-name">{name}</span>{line ? <>{' '}<span className="episode-line" data-left={partly || undefined}>{soon ? <span className="sr-only">Out </span> : null}{line}</span></> : partly ? <span className="sr-only"> Partly watched</span> : null}</span>
      </button>
      <button type="button" className="episode-tick" aria-label={`Watched: ${name}`} aria-pressed={watched} disabled={!watchReady} aria-disabled={toggle.isPending || undefined} onClick={() => { if (!toggle.isPending) toggle.mutate(!watched) }}>
        {watched ? <Check aria-hidden="true" /> : <Circle aria-hidden="true" />}
      </button>
      {toggle.error ? <p role="alert">{toggle.error.message}</p> : null}
    </li>
  )
})
