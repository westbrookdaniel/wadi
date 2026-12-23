import { useStreams } from './use-streams'
import { useQuery } from '@tanstack/react-query'

import { defaultWatchState, findWatchState, watchDataQuery } from '@/api/queries'
import type { MediaPreview } from '@/api/types'

import { DetailShell } from './detail-shell'
import { DetailStreamControls } from './detail-stream-controls'
import type { PlaybackTarget, PlayableStream } from './types'
import { useWatchToggle } from './use-watch-toggle'
import { WatchDataError, WatchedButton } from './watch-state'

export function MovieDetailPage({
  media,
  detailsLoading,
  listAction,
  onBack,
  onPlay,
}: {
  media: MediaPreview
  detailsLoading?: boolean
  listAction?: React.ReactNode
  onBack: () => void
  onPlay: (stream: PlayableStream, target: PlaybackTarget) => void
}) {
  const streams = useStreams(media.type, media.id, Boolean(media))
  const watchData = useQuery(watchDataQuery(media.type, media.id, Boolean(media)))
  const watchState = findWatchState(watchData.data, null) ?? defaultWatchState(media.type, media.id, null)
  const toggleWatched = useWatchToggle(media.type, media.id, null)

  return (
    <DetailShell
      media={media}
      detailsLoading={detailsLoading}
      onBack={onBack}
      sideLabel="Available streams"
      sideTitle="Streams"
      sideContent={
        <DetailStreamControls
          key={`${media.type}:${media.id}`}
          target={{ mediaType: media.type, mediaId: media.id, videoId: null }}
          error={streams.error}
          failures={streams.failures}
          onRetry={() => void streams.refetch()}
          streams={streams.data ?? []}
          isLoading={streams.isFetching}
          onPlay={(stream) =>
            onPlay(stream, {
              mediaType: media.type,
              mediaId: media.id,
              overrideMediaId: media.id,
              videoId: null,
              episodeContext: null,
            })
          }
        />
      }
    >
      <div className="flex flex-wrap items-start gap-2">
      {media.type === 'movie' ? (
        <WatchedButton
          watched={watchState.watched}
          isPending={toggleWatched.isPending || watchData.isLoading}
          disabled={watchData.isError}
          onClick={() => toggleWatched.mutate(!watchState.watched)}
        />
      ) : null}
      {listAction}
      </div>
      {toggleWatched.error ? <p role="alert" className="text-xs text-destructive">{toggleWatched.error.message}</p> : null}
      {watchData.error ? <WatchDataError error={watchData.error} onRetry={() => void watchData.refetch()} /> : null}
    </DetailShell>
  )
}
