import { skipToken, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { browseLayoutQuery, episodesQuery, queryKeys } from '@/api/queries'
import { useIsPhone } from '@/hooks/use-media-query'
import { useAppStore } from '@/store/app-store'
import { NEW_EPISODES_ROW_KEY, normalizeBrowseLayout } from './browse-layout'
import { clearedIn, episodeLibraryQuery, type Bell } from './new-episodes-state'
import { defaultReleasePreferences, ReleaseContext, selectReleases, withReleaseSlot } from './release-feed'

/** `browsing` pages keep releases current. Elsewhere the bell shows what is known, and asks once when nothing is. */
export function ReleaseProvider({ children, browsing, navigation }: { children: ReactNode; browsing: boolean; navigation: boolean }) {
  const profileId = useAppStore(state => state.activeProfileId)
  const revision = useAppStore(state => state.authRevision)
  const phone = useIsPhone()
  const layout = useQuery(browseLayoutQuery())
  const preferences = { ...defaultReleasePreferences, ...layout.data?.newEpisodes }
  const on = !normalizeBrowseLayout(layout.data).pages.home.hidden.includes(NEW_EPISODES_ROW_KEY)
  const refreshes = browsing && Boolean(profileId) && (preferences.showBadges || on)
  const bellOnly = !browsing && navigation && !phone && Boolean(profileId && layout.data) && on
  const client = useQueryClient()
  const options = episodeLibraryQuery(preferences.listId)
  const library = useQuery({ ...options, enabled: query => refreshes || bellOnly && query.state.data === undefined })
  const bell = useQuery<Bell>({ queryKey: queryKeys.bell, queryFn: skipToken }).data
  const shows = library.data?.items ?? []
  // Wait for the shared answer to be current before asking for single shows.
  const current = library.isError || Boolean(library.data) && !client.getQueryState(options.queryKey)?.isInvalidated
  const queries = useQueries({ queries: shows.map(show => {
    const options = episodesQuery(show.media_id, profileId)
    // Watching an episode refreshes that show's own catalog, which is then newer than the shared answer.
    const own = client.getQueryState(options.queryKey)
    const changed = Boolean(own?.data) && (own!.isInvalidated || own!.dataUpdatedAt > library.dataUpdatedAt)
    return { ...options, enabled: refreshes && current && (!show.fresh || changed), queryFn: (context: Parameters<NonNullable<typeof options.queryFn>>[0]) => withReleaseSlot(context.signal, async () => {
      if (useAppStore.getState().activeProfileId !== profileId || useAppStore.getState().authRevision !== revision) throw new DOMException('Profile changed', 'AbortError')
      return options.queryFn!(context)
    }) }
  }) })
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(timer) }, [])
  const unwatched = selectReleases(queries.flatMap((query, index) => (query.data && (!shows[index].fresh || query.dataUpdatedAt > library.dataUpdatedAt) ? query.data.items : shows[index].episodes).flatMap(episode => episode.watched ? [] : [{ show: shows[index], episode }])), preferences, now)
  const counts: Record<string, number> = {}
  if (preferences.showBadges) for (const { show } of unwatched) counts[show.media_id] = (counts[show.media_id] ?? 0) + 1
  const isCleared = clearedIn(bell)
  return <ReleaseContext value={{
    releases: unwatched.filter(({ show, episode }) => !isCleared(show.media_id, episode.videoIds)), counts, on, openedAt: bell?.opened_at,
    waiting: library.isLoading || shows.some((show, index) => !show.fresh && !show.episodes.length && queries[index].isPending && queries[index].isFetching), failed: library.isError && !library.data,
    // Asks again only when the answer is old.
    reload: () => { client.fetchQuery(options).catch(() => {}) },
  }}>{children}</ReleaseContext>
}
