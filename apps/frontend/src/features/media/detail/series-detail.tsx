import { useQuery } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { episodesQuery, watchDataQuery } from '@/api/queries'
import type { MediaPreview } from '@/api/types'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store/app-store'

import { runtimeMinutes } from '../../../../shared/title-meta.js'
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
  // Not knowing what was watched, or not finding it among these episodes, may only mean that it is still on its way.
  const watchPending = watchData.isPending && !watchData.failureCount && !watchData.isPaused
  const listPending = Boolean(watchData.data?.items.length) && !upTo && !states.size && catalog.isLoading && !catalog.failureCount && !catalog.isPaused
  const landing = useLanding(episodes.length > 0, !linked && (watchPending || listPending), () => {
    if (linked) return { season: linked.season, episodeId: linked.id }
    if (asked !== undefined && seasons.includes(asked)) return { season: asked, episodeId: upTo?.season === asked ? upTo.id : undefined }
    if (upTo) return { season: upTo.season, episodeId: upTo.id }
    const remembered = readLastSeason(profileId, media.id)
    return { season: remembered !== undefined && seasons.includes(remembered) ? remembered : defaultSeason(seasons) }
  })

  const [chosen, setChosen] = useState<Selection>()
  const wanted = chosen ? chosen.season : linked ? linked.season : landing?.season ?? null, season = seasons.includes(wanted) ? wanted : defaultSeason(seasons)
  useEffect(() => { if (landing) saveLastSeason(profileId, media.id, season) }, [landing, media.id, profileId, season])
  // The id a link came with, which can be another addon's for the same episode.
  const openId = chosen ? chosen.episodeId : linked ? preferredVideoId ?? linked.id : null, open = episodes.find(episode => matchesEpisode(episode, openId))
  const choose = useCallback((selection: Selection) => { setChosen(selection); onSelectionChange?.(selection) }, [onSelectionChange])
  const openEpisode = useCallback((episode: Episode) => choose({ season: episode.season, episodeId: episode.id }), [choose])
  const shown = useMemo(() => inSeason(episodes, season), [episodes, season])
  const usualLength = runtimeMinutes(media.raw.runtime)

  // Kept for the way back, after `open` is gone.
  const [last, setLast] = useState<{ episode: Episode; id: string }>()
  if (open && openId && (open !== last?.episode || openId !== last.id)) setLast({ episode: open, id: openId })

  return (
    <TitlePage
      media={media}
      detailsLoading={detailsLoading}
      onBack={onBack}
      below={below}
      actions={<>{actions}{watchData.error ? <WatchDataError error={watchData.error} onRetry={() => void watchData.refetch()} /> : null}</>}
      sideLabel={open ? 'Available sources' : 'Available episodes'}
      side={<Slide
        open={Boolean(open)}
        returnTo={list => last && list.querySelector<HTMLElement>(`[data-episode="${CSS.escape(last.episode.id)}"] .episode-main`)}
        under={landing && episodes.length ? (
          <SeasonTabs seasons={seasons} season={season} onSeason={next => choose({ season: next, episodeId: null })}>
            <EpisodeList mediaId={media.id} episodes={shown} states={states} watchReady={Boolean(watchData.data)} usualLength={usualLength} upTo={upTo?.id} startAt={landing.episodeId} onSelect={openEpisode} />
          </SeasonTabs>
        ) : episodes.length || catalog.isLoading || detailsLoading ? <EpisodeListSkeleton />
          : catalog.error ? <div role="alert" className="title-side-message"><p>Could not load episodes. {catalog.error.message}</p><Button variant="secondary" onClick={() => void catalog.refetch()}>Retry</Button></div>
          : <p className="title-side-message">No episodes found for this series.</p>}
        over={last ? <EpisodeSources key={last.id} media={media} episode={last.episode} videoId={last.id} episodes={episodes} onBack={() => choose({ season: last.episode.season, episodeId: null })} onPlay={onPlay} /> : null}
      />}
    />
  )
}

function EpisodeSources({ media, episode, videoId, episodes, onBack, onPlay }: { media: MediaPreview; episode: Episode; videoId: string; episodes: Episode[]; onBack: () => void; onPlay: Play }) {
  const streams = useStreams(media.type, videoId, true)
  return <>
    <div className="title-side-heading title-side-back">
      <button type="button" className="title-side-button" aria-label="Back to episodes" onClick={onBack}><ArrowLeft aria-hidden="true" /></button>
      <h2 className="min-w-0 flex-1"><SourcesHeading sources={streams}><span className="line-clamp-2">{episodeName(episode)}</span></SourcesHeading></h2>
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
