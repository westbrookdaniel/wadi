import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { browseLayoutQuery, queryKeys, updateBrowseLayout } from '@/api/queries'
import type { BrowseLayout } from '@/api/types'
import { normalizeBrowseLayout } from '@/features/catalog/browse-layout'
import { dismissSettingActions } from '@/components/ui/toast-context'
import { flushAutosaves } from '@/lib/autosave'

/** What a profile wants made for it, besides the top of Home (`shared/top-of-home.js`). Stored in the Home layout. */
export type MadeForYou = { search: boolean; channels: boolean }

export function readMadeForYou(layout: Partial<BrowseLayout> | null | undefined): MadeForYou {
  return {
    search: layout?.madeForYou?.search ?? true,
    channels: layout?.madeForYou?.channels ?? true,
  }
}

export function writeMadeForYou(layout: BrowseLayout, change: Partial<MadeForYou>): BrowseLayout {
  return { ...layout, madeForYou: { search: true, channels: true, ...layout.madeForYou, ...change } }
}

/** The saved choices, and a way to change them without touching the rest of the Home layout. */
export function useMadeForYou() {
  const queryClient = useQueryClient()
  const layout = useQuery(browseLayoutQuery())
  const save = useMutation({
    scope: { id: 'made-for-you' },
    mutationFn: async (change: Partial<MadeForYou>) => {
      // A change made in Settings a moment ago may still be on its way; build on it.
      await flushAutosaves()
      // Undo there puts back the whole layout, and this change with it.
      dismissSettingActions()
      return updateBrowseLayout(writeMadeForYou(normalizeBrowseLayout(await queryClient.fetchQuery(browseLayoutQuery())), change))
    },
    onSuccess: saved => queryClient.setQueryData(queryKeys.browseLayout, saved),
  })
  return { choices: layout.data ? readMadeForYou(layout.data) : null, isLoading: layout.isLoading, update: save.mutate, isSaving: save.isPending, error: save.error }
}
