import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useCallback, useRef } from 'react'

import { queryKeys, setWatchState } from '@/api/queries'
import { reportPlaying, updateGuide, type Channel, type Programme } from './channels'

export function markWatched(client: QueryClient, item: Programme) {
  const { type, id } = item.media
  void setWatchState({ media_type: type, media_id: id, video_id: item.video, watched: true }).then(() => {
    for (const queryKey of [['episodes', id], queryKeys.watchData(type, id), queryKeys.continueWatching(20), queryKeys.continueWatching(12)]) void client.invalidateQueries({ queryKey })
  }, () => { /* Playback goes on; it can still be marked by hand. */ })
}

/** What the server hears about the programme on screen. Reports go one at a time and stop once it is over. */
export function useProgrammeReports(channel: Channel, item: Programme) {
  const client = useQueryClient()
  const over = useRef(false)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const send = useCallback((body: { position: number; duration?: number }) => {
    if (over.current) return
    queue.current = queue.current.then(() => reportPlaying(channel.id, { item: item.id, ...body })).then(saved => updateGuide(client, saved)).catch(() => { /* The next report carries the same facts. */ })
  }, [channel.id, client, item.id])
  /** Resolves true once, when everything already sent has been answered. */
  const finish = useCallback(async () => {
    if (over.current) return false
    over.current = true
    await queue.current
    return true
  }, [])
  return { send, finish, markWatched: useCallback(() => markWatched(client, item), [client, item]) }
}
