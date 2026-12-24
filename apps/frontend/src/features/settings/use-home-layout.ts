import { useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { browseLayoutQuery, catalogsQuery, listsQuery, queryKeys, updateBrowseLayout } from '@/api/queries'
import type { BrowseLayout } from '@/api/types'
import { useAutosave } from '@/lib/autosave'
import { useAppStore } from '@/store/app-store'
import { buildBrowseRowCandidates, normalizeBrowseLayout, type BrowseRowCandidate } from '../catalog/browse-layout'
import { readMadeForYou } from '../for-you/preferences'

export type HomeData = { saved: BrowseLayout; candidates: BrowseRowCandidate[] }
/** What the Home pages need before they can be drawn. */
export function useHomeData(): { data: HomeData | null; retry: (() => void) | null } {
  const catalogs = useQuery(catalogsQuery()), lists = useQuery(listsQuery()), layout = useQuery(browseLayoutQuery())
  const failed = [catalogs, lists, layout].filter(query => query.isError && !query.data)
  return {
    data: catalogs.data && lists.data && layout.data ? { saved: layout.data, candidates: buildBrowseRowCandidates(catalogs.data, lists.data) } : null,
    retry: failed.length ? () => failed.forEach(query => void query.refetch()) : null,
  }
}

/** The Home layout and how to change it. It is saved whole, so every page about it shares one saver. */
export function useHomeLayout(saved: BrowseLayout) {
  const client = useQueryClient(), profileId = useAppStore(state => state.activeProfileId)
  const { authRevision } = useAppStore.getState()
  const key = queryKeys.browseLayout
  const { value: layout, change } = useAutosave(JSON.stringify(['home', authRevision, profileId]), useMemo(() => normalizeBrowseLayout(saved), [saved]), async next => {
    const before = client.getQueryData<BrowseLayout>(key)
    await client.cancelQueries({ queryKey: key })
    // The server keeps the last switches when they are left out, so Undo and Reset have to name them.
    const result = normalizeBrowseLayout(await updateBrowseLayout({ ...next, madeForYou: { search: true, channels: true, ...next.madeForYou } }, profileId))
    await client.cancelQueries({ queryKey: key })
    client.setQueryData(key, result)
    // The guide is made again without, or with, the ready-made channels.
    if (readMadeForYou(next).channels !== readMadeForYou(before).channels) for (const queryKey of [['channels'], ['channels-refresh']]) void client.invalidateQueries({ queryKey })
    return result
  })
  return { layout, change }
}
