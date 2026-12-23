import type { MediaPreview } from '@/api/types'

import { MovieDetailPage } from './movie-detail'
import { SeriesDetailPage } from './series-detail'
import { StreamPlaybackPage } from './stream-playback-page'
import type { PlaybackTarget, PlayableStream } from './types'

export type { PlaybackTarget, PlayableStream }
export { StreamPlaybackPage }

export function MediaDetailPage({
  media,
  detailsLoading,
  listAction,
  preferredVideoId,
  preferredSeason,
  onSeriesSelectionChange,
  onBack,
  onPlay,
}: {
  media: MediaPreview | null
  detailsLoading?: boolean
  listAction?: React.ReactNode
  preferredVideoId?: string | null
  preferredSeason?: string
  onSeriesSelectionChange?: (selection: {
    season: number | null
    episodeId: string | null
  }) => void
  onBack: () => void
  onPlay: (stream: PlayableStream, target: PlaybackTarget) => void
}) {
  if (!media) {
    return null
  }

  if (media.type === 'series') {
    return (
      <SeriesDetailPage
        key={media.id}
        media={media}
        detailsLoading={detailsLoading}
        listAction={listAction}
        preferredVideoId={preferredVideoId}
        preferredSeason={preferredSeason}
        onSelectionChange={onSeriesSelectionChange}
        onBack={onBack}
        onPlay={onPlay}
      />
    )
  }

  return <MovieDetailPage key={`${media.type}:${media.id}`} media={media} detailsLoading={detailsLoading} listAction={listAction} onBack={onBack} onPlay={onPlay} />
}
