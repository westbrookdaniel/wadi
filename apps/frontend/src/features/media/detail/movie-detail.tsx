import { useQuery } from '@tanstack/react-query'

import { watchDataQuery } from '@/api/queries'
import type { MediaPreview } from '@/api/types'

import { SourceList, SourcesHeading } from './source-list'
import { WatchDataError } from './title-actions'
import { TitlePage } from './title-page'
import type { PlaybackTarget, PlayableStream } from './types'
import { useStreams } from './use-streams'

/** A film, and anything else that plays without episodes. */
export function MovieDetailPage({ media, detailsLoading, actions, below, onBack, onPlay }: {
  media: MediaPreview
  detailsLoading?: boolean
  actions?: React.ReactNode
  below?: React.ReactNode
  onBack: () => void
  onPlay: (stream: PlayableStream, target: PlaybackTarget) => void
}) {
  const streams = useStreams(media.type, media.id, true)
  const watchData = useQuery(watchDataQuery(media.type, media.id))
  return (
    <TitlePage
      media={media}
      detailsLoading={detailsLoading}
      onBack={onBack}
      below={below}
      actions={<>{actions}{watchData.error ? <WatchDataError error={watchData.error} onRetry={() => void watchData.refetch()} /> : null}</>}
      sideLabel="Available sources"
      side={<div className="title-pane">
        <h2 className="title-side-heading"><SourcesHeading sources={streams}>Sources</SourcesHeading></h2>
        <SourceList
          target={{ mediaType: media.type, mediaId: media.id, videoId: null }}
          sources={streams}
          onPlay={stream => onPlay(stream, { mediaType: media.type, mediaId: media.id, overrideMediaId: media.id, videoId: null, episodeContext: null })}
        />
      </div>}
    />
  )
}
