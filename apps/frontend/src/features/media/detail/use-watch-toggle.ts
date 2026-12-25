import { useMutation, useQueryClient } from '@tanstack/react-query'

import { queryKeys, refreshWatched, setWatchState, watchScope } from '@/api/queries'
import type { WatchState } from '@/api/types'

export function useWatchToggle(mediaType: string, mediaId: string, videoId: string | null) {
  const queryClient = useQueryClient()

  return useMutation({
    // The place saved on leaving the player may still be on its way. After this it would mark the title watched again.
    scope: watchScope(mediaType, mediaId, videoId),
    mutationFn: (watched: boolean) =>
      setWatchState({
        media_type: mediaType,
        media_id: mediaId,
        video_id: videoId,
        watched,
      }),
    onSuccess: (state) => {
      queryClient.setQueryData(queryKeys.watchData(mediaType, mediaId), (existing: { items?: WatchState[] } | undefined) => {
        if (!existing) {
          return { media_type: mediaType, media_id: mediaId, items: [state] }
        }
        const items = existing.items ?? []
        const index = items.findIndex((item) => (item.video_id ?? null) === videoId)
        return {
          ...existing,
          items: index >= 0 ? items.map((item, itemIndex) => (itemIndex === index ? state : item)) : [...items, state],
        }
      })
      refreshWatched(queryClient, mediaType, mediaId)
    },
  })
}
