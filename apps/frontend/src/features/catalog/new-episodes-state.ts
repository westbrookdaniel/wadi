import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { useContext, useMemo, useState } from 'react'
import { z } from 'zod'
import { apiRequest } from '@/api/client'
import { queryKeys } from '@/api/queries'
import { useToast } from '@/components/ui/toast-context'
import { useAppStore } from '@/store/app-store'
import { episodeCatalogSchema } from '../media/detail/episode-catalog'
import { groupByShow, outAt, ReleaseContext, type NewShow } from './release-feed'

const bellSchema = z.object({ opened_at: z.string().nullable(), cleared: z.array(z.tuple([z.string(), z.string()])) })
/** When the list was last opened, and the episodes cleared from it, as pairs of show and video. */
export type Bell = z.infer<typeof bellSchema>

// One answer holds the recent releases the server already knows. A show it has no current catalog
// for is not fresh, and is refreshed on its own. An older server sends no episodes and no bell.
const librarySchema = z.object({ items: z.array(z.object({
  media_id: z.string(), title: z.string(), poster: z.string().nullable(),
  fresh: z.boolean().default(false), episodes: episodeCatalogSchema.shape.items.default([]),
})), truncated: z.boolean(), bell: bellSchema.default({ opened_at: null, cleared: [] }) })

const mutationKey = ['new-episodes']
let changes = 0

/** Also fills `queryKeys.bell`, which has no request of its own. */
export const episodeLibraryQuery = (listId: string) => {
  const { bell: bellKey } = queryKeys
  return queryOptions({
    queryKey: queryKeys.episodeLibrary(listId),
    queryFn: async ({ client, signal }) => {
      const before = changes
      const { bell, ...library } = librarySchema.parse(await apiRequest('/api/episode-library?releases=1&listId=' + encodeURIComponent(listId), { signal }))
      // Whatever was opened or cleared while this was on its way is newer than its answer.
      if (before === changes && !client.isMutating({ mutationKey })) client.setQueryData<Bell>(bellKey, bell)
      return library
    },
    staleTime: 60_000,
  })
}

const pairKey = (pair: readonly [string, string]) => pair.join('\n')
/** Whether an episode was cleared, under any of the ids addons know it by. */
export function clearedIn(bell: Bell | undefined) {
  const cleared = new Set(bell?.cleared.map(pairKey))
  return (show: string, videoIds: string[]) => cleared.size > 0 && videoIds.some(id => cleared.has(pairKey([show, id])))
}

function useBellChange<Input, Output>(send: (input: Input, profileId: string | null) => Promise<Output>, apply: (bell: Bell, input: Input) => Bell, more: { onSuccess?: (output: Output, input: Input) => void; onError?: (error: Error, input: Input) => void } = {}) {
  const client = useQueryClient(), { bell: bellKey } = queryKeys, profileId = useAppStore(state => state.activeProfileId)
  return useMutation({
    mutationKey, scope: { id: 'new-episodes' }, ...more,
    mutationFn: (input: Input) => send(input, profileId),
    onMutate: input => { changes++; client.setQueryData<Bell>(bellKey, bell => bell && apply(bell, input)) },
    onSettled: () => { changes++ },
  }).mutate
}

function useMarkOpened() {
  return useBellChange(
    (_: void, profileId) => apiRequest<{ opened_at: string }>('/api/new-episodes/opened', { method: 'PUT', profileId, keepalive: true }),
    bell => ({ ...bell, opened_at: new Date().toISOString() }),
  )
}

type Clearing = { shows: NewShow[]; undo?: boolean }
const applyClearing = (bell: Bell, { shows, undo }: Clearing): Bell => {
  const pairs = shows.flatMap(({ show, episodes }) => episodes.flatMap(episode => episode.videoIds.map((id): [string, string] => [show.media_id, id])))
  const keys = new Set(pairs.map(pairKey)), others = bell.cleared.filter(pair => !keys.has(pairKey(pair)))
  return { ...bell, cleared: undo ? others : [...others, ...pairs] }
}
/** Takes shows out of the list at once, with Undo, and puts them back when that could not be saved. */
export function useClearNewEpisodes() {
  const client = useQueryClient(), { toast } = useToast(), { bell: bellKey } = queryKeys
  const change = useBellChange<Clearing, null>(
    ({ shows, undo }, profileId) => apiRequest('/api/new-episodes/cleared', { method: 'PUT', profileId, keepalive: true, body: { cleared: !undo, items: shows.map(({ show, episodes }) => ({ media_id: show.media_id, video_ids: episodes.flatMap(episode => episode.videoIds) })) } }),
    applyClearing,
    {
      onSuccess: (_, { shows, undo }) => { if (!undo) toast({ title: shows.length === 1 ? `Cleared ${shows[0].show.title}.` : 'Cleared new episodes.', action: { label: 'Undo', onClick: () => change({ shows, undo: true }) } }) },
      onError: (error, { shows, undo }) => {
        client.setQueryData<Bell>(bellKey, bell => bell && applyClearing(bell, { shows, undo: !undo }))
        toast({ title: `Could not update New episodes. ${error.message}`, tone: 'error' })
      },
    },
  )
  return change
}

type Since = string | null | undefined
const isNewSince = ({ episodes }: NewShow, since: Since) => since !== undefined && episodes.some(episode => outAt(episode) > (since ? Date.parse(since) : 0))

/** The list, whether it is open, and how many shows are new since it last was. Those keep their dots until it closes. */
export function useNewEpisodes() {
  const { releases, on, openedAt, reload } = useContext(ReleaseContext), markOpened = useMarkOpened()
  const entries = useMemo(() => groupByShow(releases), [releases])
  const [seen, setSeen] = useState<{ since: Since } | null>(null), since = seen?.since === undefined ? openedAt : seen.since
  return {
    on, entries, open: Boolean(seen), isNew: (entry: NewShow) => isNewSince(entry, since),
    count: entries.filter(entry => isNewSince(entry, since)).length,
    setOpen: (open: boolean) => {
      // Closing counts too, for what arrived meanwhile.
      if (entries.some(entry => isNewSince(entry, openedAt))) markOpened()
      if (open) reload()
      setSeen(open ? { since: openedAt } : null)
    },
  }
}
export type NewEpisodes = ReturnType<typeof useNewEpisodes>
