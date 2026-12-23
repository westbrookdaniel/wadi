import { useMutation, useQueryClient } from '@tanstack/react-query'

import { queryKeys, setContinueDismissed, setWatchState } from '@/api/queries'
import type { ContinueWatchingItem } from '@/api/types'
import { useToast } from '@/components/ui/toast-context'
import { useAppStore } from '@/store/app-store'

type Action = 'watched' | 'dismiss'
type Change = { item: ContinueWatchingItem; action: Action; undo?: boolean; name: string }

const isSame = (a: ContinueWatchingItem, b: ContinueWatchingItem) =>
  a.media_type === b.media_type && a.media_id === b.media_id && (a.video_id ?? null) === (b.video_id ?? null)

/** Takes a title out of Continue Watching at once, and puts it back on undo or failure. */
export function useContinueActions() {
  const client = useQueryClient()
  const { toast } = useToast()
  const mutationKey = ['continue-actions']

  const change = useMutation({
    mutationKey,
    mutationFn: async ({ item, action, undo }: Change) => {
      const identity = { media_type: item.media_type, media_id: item.media_id, video_id: item.video_id ?? null }
      if (action === 'dismiss') return setContinueDismissed({ ...identity, dismissed: !undo })
      return setWatchState({ ...identity, watched: !undo, ...(undo ? { position_seconds: item.position_seconds } : {}) })
    },
    onMutate: async ({ item, undo }: Change) => {
      const profileId = useAppStore.getState().activeProfileId
      const key = queryKeys.continueWatching(12)
      await client.cancelQueries({ queryKey: ['continue-watching'] })
      const previous = client.getQueryData<ContinueWatchingItem[]>(key) ?? []
      const others = previous.filter(entry => !isSame(entry, item))
      client.setQueryData(key, undo ? restore(others, item) : others)
      return { key, profileId }
    },
    onError: (error, { item, undo, name }, context) => {
      if (context) client.setQueryData<ContinueWatchingItem[]>(context.key, current => {
        const others = (current ?? []).filter(entry => !isSame(entry, item))
        return undo ? others : restore(others, item)
      })
      toast({ title: `Could not update ${name}. ${error.message}`, tone: 'error' })
    },
    onSuccess: (saved, { item, action, undo, name }, context) => {
      if (undo) return
      // This page may be older than what another tab or device played since. Undo returns to the place the server had.
      const before = { ...item, position_seconds: saved?.position_seconds ?? item.position_seconds }
      toast({
        title: action === 'dismiss' ? `Removed ${name} from Continue Watching.` : `Marked ${name} as watched.`,
        action: {
          label: 'Undo',
          // Requests go to the active profile, so an undo must not follow the viewer to another one.
          onClick: () => { if (useAppStore.getState().activeProfileId === context.profileId) change.mutate({ item: before, action, undo: true, name }) },
        },
      })
    },
    onSettled: (_, __, { item, action }) => {
      // A refetch between two quick changes would briefly bring the second title back.
      if (client.isMutating({ mutationKey }) === 1) void client.invalidateQueries({ queryKey: ['continue-watching'] })
      if (action === 'watched') {
        void client.invalidateQueries({ queryKey: ['watch-data', item.media_type, item.media_id] })
        void client.invalidateQueries({ queryKey: ['episodes', item.media_id] })
        // New episodes reads one shared answer, not each show's own.
        if (item.media_type === 'series') void client.invalidateQueries({ queryKey: ['lists', 'episode-library'] })
      }
    },
  })

  return change.mutate
}

function restore(items: ContinueWatchingItem[], item: ContinueWatchingItem) {
  return [...items, item].sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))
}
