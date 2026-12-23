import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { z } from 'zod'
import { apiRequest } from '@/api/client'
import { browseLayoutQuery, episodesQuery, queryKeys } from '@/api/queries'
import { useAppStore } from '@/store/app-store'
import { episodeCatalogSchema } from '../media/detail/episode-catalog'
import { defaultReleasePreferences, ReleaseContext, selectReleases, withReleaseSlot } from './release-feed'

// One answer holds the recent releases the server already knows. A show it has no current catalog
// for is not fresh, and is refreshed on its own. An older server sends no episodes at all.
const librarySchema = z.object({ items: z.array(z.object({
  media_id: z.string(), title: z.string(), poster: z.string().nullable(),
  fresh: z.boolean().default(false), episodes: episodeCatalogSchema.shape.items.default([]),
})), truncated: z.boolean() })
export function ReleaseProvider({ children, enabled }: { children: ReactNode; enabled: boolean }) {
  const profileId = useAppStore(state => state.activeProfileId)
  const revision = useAppStore(state => state.authRevision)
  const layout = useQuery(browseLayoutQuery())
  const preferences = { ...defaultReleasePreferences, ...layout.data?.newEpisodes }
  const shouldLoad = enabled && Boolean(profileId) && (preferences.showBadges || !layout.data?.pages.home.hidden.includes('new_episodes'))
  const client = useQueryClient()
  const library = useQuery({ queryKey: queryKeys.episodeLibrary(preferences.listId), queryFn: async ({ signal }) => librarySchema.parse(await apiRequest('/api/episode-library?releases=1&listId=' + encodeURIComponent(preferences.listId), { signal })), enabled: shouldLoad, staleTime: 60_000 })
  const shows = library.data?.items ?? []
  // Wait for the shared answer to be current before asking for single shows.
  const current = library.isError || Boolean(library.data) && !client.getQueryState(queryKeys.episodeLibrary(preferences.listId))?.isInvalidated
  const queries = useQueries({ queries: shows.map(show => {
    const options = episodesQuery(show.media_id, profileId)
    // Watching an episode refreshes that show's own catalog, which is then newer than the shared answer.
    const own = client.getQueryState(options.queryKey)
    const changed = Boolean(own?.data) && (own!.isInvalidated || own!.dataUpdatedAt > library.dataUpdatedAt)
    return { ...options, enabled: shouldLoad && current && (!show.fresh || changed), queryFn: (context: Parameters<NonNullable<typeof options.queryFn>>[0]) => withReleaseSlot(context.signal, async () => {
      if (useAppStore.getState().activeProfileId !== profileId || useAppStore.getState().authRevision !== revision) throw new DOMException('Profile changed', 'AbortError')
      return options.queryFn!(context)
    }) }
  }) })
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(timer) }, [])
  const releases = selectReleases(queries.flatMap((query, index) => (query.data && (!shows[index].fresh || query.dataUpdatedAt > library.dataUpdatedAt) ? query.data.items : shows[index].episodes).map(episode => ({ show: shows[index], episode }))), preferences, now)
  const counts: Record<string, number> = {}
  if (preferences.showBadges) for (const { show, episode } of releases) if (episode.releaseState === 'released' && !episode.watched) counts[show.media_id] = (counts[show.media_id] ?? 0) + 1
  return <ReleaseContext value={{ releases, counts, preferences, waiting: library.isLoading || shows.some((show, index) => !show.fresh && !show.episodes.length && queries[index].isPending), loading: library.isFetching || queries.some(query => query.isFetching), incomplete: Boolean(library.error || library.data?.truncated || queries.some(query => query.error || query.data?.stale)) }}>{children}</ReleaseContext>
}
