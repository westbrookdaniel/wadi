import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { browseLayoutQuery, queryKeys, updateBrowseLayout } from '@/api/queries'
import type { BrowseLayout } from '@/api/types'
import { normalizeBrowseLayout } from '@/features/catalog/browse-layout'
import { dismissSettingActions } from '@/components/ui/toast-context'
import { flushAutosaves } from '@/lib/autosave'

/**
 * What a profile wants made for it. Stored in the Home layout:
 * the top of Home is one choice (`hero.source`, or `hero.hidden` for off), so no second switch
 * can disagree with it. Search and channels sit beside it in `madeForYou`.
 */
export type MadeForYou = {
  /** 'auto' is For you, 'first' is the first available catalog, 'off' hides it. Anything else is a row key. */
  topOfHome: string
  search: boolean
  channels: boolean
}

export function readMadeForYou(layout: Partial<BrowseLayout> | null | undefined): MadeForYou {
  return {
    topOfHome: layout?.hero?.hidden ? 'off' : layout?.hero?.source ?? 'auto',
    search: layout?.madeForYou?.search ?? true,
    channels: layout?.madeForYou?.channels ?? true,
  }
}

export function writeMadeForYou(layout: BrowseLayout, change: Partial<MadeForYou>): BrowseLayout {
  const { topOfHome, ...switches } = change
  const hero = { hidden: false, source: 'auto', rotate: true, ...layout.hero }
  return {
    ...layout,
    ...(topOfHome === undefined ? {} : { hero: topOfHome === 'off' ? { ...hero, hidden: true } : { ...hero, hidden: false, source: topOfHome } }),
    ...(Object.keys(switches).length ? { madeForYou: { search: true, channels: true, ...layout.madeForYou, ...switches } } : {}),
  }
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
