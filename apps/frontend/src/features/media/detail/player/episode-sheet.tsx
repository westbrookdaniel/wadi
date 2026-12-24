import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Artwork } from '@/components/artwork'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/app-store'
import type { WatchState } from '@/api/types'
import { hasSeen, useSpoilers } from '../../spoilers'
import { seasonLabel } from '../episode-labels'
import { formatEpisodeReleaseDate, saveLastSeason } from '../series-url-state'
import { SourceList } from '../source-list'
import type { Episode, PlaybackTarget } from '../types'
import { episodeBadge } from './episode-badge'
import type { useEpisodeChange } from './use-episode-change'

/** The show's episodes, and the sources for the one picked. */
export function EpisodeSheet({ target, states, episodes, change, onSelect }: {
  target: PlaybackTarget
  episodes: Episode[]
  /** What was watched, once that is known. */
  states: Map<string, WatchState>
  change: ReturnType<typeof useEpisodeChange>
  onSelect: (episode: Episode) => void
}) {
  const { safe } = useSpoilers()
  const [season, setSeason] = useState(target.episodeContext?.season ?? null)
  return <Dialog open={change.open} onOpenChange={change.onOpenChange}>
    <DialogContent
      showCloseButton
      className="dark player-sheet top-0 right-0 left-auto h-dvh max-h-none w-[min(430px,100vw)] translate-x-0 translate-y-0 content-start overflow-y-auto rounded-none p-0 data-open:slide-in-from-right-full data-closed:slide-out-to-right-full data-open:zoom-in-100 data-closed:zoom-out-100"
    >
      <DialogTitle className="pr-12">Episodes</DialogTitle>
      <EpisodeList episodes={episodes} states={states} chosenSeason={season} playing={target.videoId} onSelect={onSelect}
        onSeason={next => { setSeason(next); saveLastSeason(useAppStore.getState().activeProfileId, target.mediaId, next) }} />
      {change.pending ? <div className="grid gap-3">
        <p className="text-sm">{change.finding ? 'Finding' : 'Choose'} a source for {safe(change.pending, hasSeen(states.get(change.pending.id))).title}</p>
        <SourceList sources={change.sources} target={change.pendingTarget} onPlay={change.play} />
      </div> : null}
    </DialogContent>
  </Dialog>
}

function EpisodeList({ episodes, states, chosenSeason, playing, onSeason, onSelect }: {
  episodes: Episode[]
  states: Map<string, WatchState>
  chosenSeason: number | null
  playing: string | null
  onSeason: (season: number | null) => void
  onSelect: (episode: Episode) => void
}) {
  const seasons = useMemo(() => [...new Set(episodes.map(episode => episode.season))], [episodes])
  const season = chosenSeason ?? seasons[0] ?? null
  const index = seasons.indexOf(season)
  return <div className="grid min-h-0 gap-4">
    <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2">
      <Button type="button" variant="ghost" size="icon" aria-label="Previous season" disabled={index <= 0} onClick={() => onSeason(seasons[index - 1])}>
        <ChevronLeft aria-hidden="true" />
      </Button>
      <Select value={season === null ? '__none' : String(season)} onValueChange={value => onSeason(value === '__none' ? null : Number(value))}>
        <SelectTrigger className="w-full" aria-label="Season">
          <SelectValue placeholder="Season" />
        </SelectTrigger>
        <SelectContent className="dark">
          {seasons.map(value => <SelectItem key={String(value)} value={value === null ? '__none' : String(value)}>{seasonLabel(value)}</SelectItem>)}
        </SelectContent>
      </Select>
      <Button type="button" variant="ghost" size="icon" aria-label="Next season" disabled={index < 0 || index >= seasons.length - 1} onClick={() => onSeason(seasons[index + 1])}>
        <ChevronRight aria-hidden="true" />
      </Button>
    </div>
    <div className="grid max-h-[calc(100dvh-170px)] gap-2 overflow-y-auto pr-1 [scrollbar-width:thin]">
      {episodes.filter(episode => episode.season === season).map(episode => <EpisodeRow key={episode.id} episode={episode} seen={hasSeen(states.get(episode.id))} active={playing === episode.id} onSelect={onSelect} />)}
    </div>
  </div>
}

function EpisodeRow({ episode, seen, active, onSelect }: { episode: Episode; seen: boolean; active: boolean; onSelect: (episode: Episode) => void }) {
  const { hidesPicture, safe } = useSpoilers()
  const released = formatEpisodeReleaseDate(episode.released)
  return <div className={cn('rounded-lg border border-border bg-card/70', active && 'border-primary/45 bg-card')}>
    <button className="grid w-full min-w-0 cursor-pointer grid-cols-[96px_1fr] gap-3 text-left" type="button" onClick={() => onSelect(episode)}>
      <Artwork src={episode.thumbnail} spoiler={hidesPicture(seen)} className="h-16 w-24 rounded-l-lg" />
      <div className="min-w-0 px-4 py-2.5">
        <strong className="block overflow-hidden text-ellipsis whitespace-nowrap">{safe(episode, seen).title}</strong>
        <span className="block text-[0.8rem] text-muted-foreground">{episodeBadge(episode)}{released ? ` · ${released}` : ''}</span>
      </div>
    </button>
  </div>
}
