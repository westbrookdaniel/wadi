import { useQuery } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { episodesQuery, watchDataQuery } from '@/api/queries'
import type { MediaPreview } from '@/api/types'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store/app-store'

import { runtimeMinutes } from '../../../../shared/title-meta.js'
import { hasSeen, useSpoilers } from '../spoilers'
import { defaultSeason, parseSeasonValue, uniqueSeasons } from './episode-labels'
import { EpisodeListSkeleton } from './detail-skeleton'
import { EpisodeList } from './episode-list'
import { episodeName, inSeason, matchesEpisode, parseEpisodes, upToEpisode, watchStates } from './episodes'
import { SeasonTabs } from './season-tabs'
import { readLastSeason, saveLastSeason } from './series-url-state'
import { Slide } from './slide'
import { SourceList, SourcesHeading } from './source-list'
import { WatchDataError } from './title-actions'
import { TitlePage } from './title-page'
import type { Episode, PlaybackTarget, PlayableStream } from './types'
import { useLanding } from './use-landing'
import { useStreams } from './use-streams'

type Play = (stream: PlayableStream, target: PlaybackTarget) => void
type Selection = { season: number | null; episodeId: string | null }

export function SeriesDetailPage({ media, detailsLoading, actions, below, preferredVideoId, preferredSeason, onSelectionChange, onBack, onPlay }: {
  media: MediaPreview
  detailsLoading?: boolean
  actions?: React.ReactNode
  below?: React.ReactNode
  preferredVideoId?: string | null
  preferredSeason?: string
  /** The address holds what is chosen, and gives it back as `preferredSeason` and `preferredVideoId`. */
  onSelectionChange?: (selection: Selection) => void
  onBack: () => void
  onPlay: Play
}) {
  const profileId = useAppStore(state => state.activeProfileId)
  const catalog = useQuery(episodesQuery(media.id, profileId)), watchData = useQuery(watchDataQuery(media.type, media.id))
  const episodes = useMemo(() => catalog.data && (!catalog.data.stale || catalog.data.items.length) ? catalog.data.items : parseEpisodes(media.raw), [catalog.data, media.raw])
  const states = useMemo(() => watchStates(episodes, watchData.data?.items), [episodes, watchData.data])
  const upTo = useMemo(() => upToEpisode(episodes, states), [episodes, states])
  const seasons = useMemo(() => uniqueSeasons(episodes), [episodes])

  const linked = episodes.find(episode => matchesEpisode(episode, preferredVideoId))
  const asked = preferredSeason === undefined ? undefined : parseSeasonValue(preferredSeason)
  // Not finding the link, or what was watched, among these episodes may only mean that the full list is still on its way.
  const listPending = catalog.isLoading && !linked && Boolean(preferredVideoId || watchData.data?.items.length && !upTo)
  const waiting = listPending || !linked && watchData.isPending
  const landing = useLanding(episodes.length > 0, waiting, !waiting && (Boolean(linked) || !watchData.isFetching), () => {
    if (linked) return { season: linked.season, episodeId: linked.id }
    if (asked !== undefined && seasons.includes(asked)) return { season: asked, episodeId: upTo?.season === asked ? upTo.id : undefined }
    if (upTo) return { season: upTo.season, episodeId: upTo.id }
    const remembered = readLastSeason(profileId, media.id)
    return { season: remembered !== undefined && seasons.includes(remembered) ? remembered : defaultSeason(seasons) }
  })

  const wanted = linked ? linked.season : asked !== undefined && seasons.includes(asked) ? asked : landing?.season ?? null, season = seasons.includes(wanted) ? wanted : defaultSeason(seasons)
  useEffect(() => { if (landing) saveLastSeason(profileId, media.id, season) }, [landing, media.id, profileId, season])
  // The id a link came with, which can be another addon's for the same episode.
  const openId = linked ? preferredVideoId ?? linked.id : null
  const openEpisode = useCallback((episode: Episode) => onSelectionChange?.({ season: episode.season, episodeId: episode.id }), [onSelectionChange])
  const shown = useMemo(() => inSeason(episodes, season), [episodes, season])
  const usualLength = runtimeMinutes(media.raw.runtime)

  // Kept for the way back, after `linked` is gone.
  const [last, setLast] = useState<{ episode: Episode; id: string }>()
  if (linked && openId && (linked !== last?.episode || openId !== last.id)) setLast({ episode: linked, id: openId })

  return (
    <TitlePage
      media={media}
      detailsLoading={detailsLoading}
      onBack={onBack}
      below={below}
      actions={<>{actions}{watchData.error ? <WatchDataError error={watchData.error} onRetry={() => void watchData.refetch()} /> : null}</>}
      sideLabel={linked ? 'Available sources' : 'Available episodes'}
      side={<Slide
        open={Boolean(linked)}
        returnTo={list => last && list.querySelector<HTMLElement>(`[data-episode="${CSS.escape(last.episode.id)}"] .episode-main`)}
        under={landing && episodes.length ? (
          <SeasonTabs seasons={seasons} season={season} onSeason={next => onSelectionChange?.({ season: next, episodeId: null })}>
            <EpisodeList key={landing.episodeId} mediaId={media.id} episodes={shown} states={states} watchReady={Boolean(watchData.data)} usualLength={usualLength} upTo={upTo?.id} startAt={landing.episodeId} onSelect={openEpisode} />
          </SeasonTabs>
        ) : episodes.length || catalog.isLoading || detailsLoading ? <EpisodeListSkeleton />
          : catalog.error ? <div role="alert" className="title-side-message"><p>Could not load episodes. {catalog.error.message}</p><Button variant="secondary" onClick={() => void catalog.refetch()}>Retry</Button></div>
          : <p className="title-side-message">No episodes found for this series.</p>}
        over={last ? <EpisodeSources key={last.id} media={media} episode={last.episode} seen={hasSeen(states.get(last.episode.id))} videoId={last.id} episodes={episodes} onBack={() => onSelectionChange?.({ season: last.episode.season, episodeId: null })} onPlay={onPlay} /> : null}
      />}
    />
  )
}

function EpisodeSources({ media, episode, seen, videoId, episodes, onBack, onPlay }: { media: MediaPreview; episode: Episode; seen: boolean; videoId: string; episodes: Episode[]; onBack: () => void; onPlay: Play }) {
  const streams = useStreams(media.type, videoId, true), { safe } = useSpoilers()
  return <>
    <div className="title-side-heading title-side-back">
      <button type="button" className="title-side-button" aria-label="Back to episodes" onClick={onBack}><ArrowLeft aria-hidden="true" /></button>
      <h2 className="min-w-0 flex-1"><SourcesHeading sources={streams}><span className="line-clamp-2">{episodeName(safe(episode, seen))}</span></SourcesHeading></h2>
    </div>
    <SourceList
      target={{ mediaType: media.type, mediaId: media.id, videoId: episode.id, episodeContext: episode }}
      sources={streams}
      onPlay={stream => onPlay(stream, {
        mediaType: media.type, mediaId: media.id, overrideMediaId: media.id, videoId, seriesEpisodes: episodes,
        episodeContext: { season: episode.season, episode: episode.episode, title: episode.title },
      })}
    />
  </>
}
