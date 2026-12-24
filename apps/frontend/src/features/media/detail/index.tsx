import type { MediaPreview } from '@/api/types'
import { ErrorState } from '@/components/status'

import { MoreOfThis } from './more-of-this'
import { MovieDetailPage } from './movie-detail'
import { SeriesDetailPage } from './series-detail'
import { TitleActions } from './title-actions'
import type { PlaybackTarget, PlayableStream } from './types'

export type { PlaybackTarget, PlayableStream }

export function MediaDetailPage({ media, detailsLoading, loadDetails, problem, preferredVideoId, preferredSeason, onSeriesSelectionChange, onBack, onPlay, onOpenMedia, onMakeChannel }: {
  media: MediaPreview
  detailsLoading?: boolean
  loadDetails?: () => Promise<MediaPreview>
  /** Nothing is known about this title. Saving it now would put one without a name in a list. */
  problem?: { error: Error; onRetry: () => void }
  preferredVideoId?: string | null
  preferredSeason?: string
  onSeriesSelectionChange?: (selection: { season: number | null; episodeId: string | null }) => void
  onBack: () => void
  onPlay: (stream: PlayableStream, target: PlaybackTarget) => void
  onOpenMedia: (media: MediaPreview) => void
  onMakeChannel: (media: MediaPreview) => void
}) {
  const known = !problem && (media.type === 'movie' || media.type === 'series')
  const page = {
    media, detailsLoading, onBack, onPlay,
    actions: problem ? <ErrorState {...problem} /> : <TitleActions media={media} loadDetails={loadDetails} onMakeChannel={known ? () => onMakeChannel(media) : undefined} />,
    below: known ? <MoreOfThis media={media} onOpenMedia={onOpenMedia} /> : undefined,
  }
  return media.type === 'series'
    ? <SeriesDetailPage key={media.id} {...page} preferredVideoId={preferredVideoId} preferredSeason={preferredSeason} onSelectionChange={onSeriesSelectionChange} />
    : <MovieDetailPage key={`${media.type}:${media.id}`} {...page} />
}
