import { useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query'

import { browseLayoutQuery, catalogsQuery, continueWatchingQuery, isMissing, listItemsQuery, listsQuery } from '@/api/queries'
import type { MediaPreview } from '@/api/types'
import { EmptyState, ErrorState, HomeSkeleton, PosterSkeletonRow } from '@/components/status'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { pageStack } from '@/lib/styles'

import { ContinuePanel } from './continue-panel'
import { FeaturedTitles } from './featured-film'
import { useTopOfHome, withoutTopRows } from './top-of-home'
import { BrowseSections } from './browse-sections'
import { buildBrowseRowCandidates, createDefaultBrowseLayout, normalizeBrowseLayout, resolveVisibleBrowseRows } from './browse-layout'

/** The page waits for a first answer. Something that failed is waited for in its own place. */
const isAwaited = (query: UseQueryResult) => query.isLoading && !query.failureCount && !query.errorUpdateCount

export function HomePage({
  onOpenMedia,
  onOpenAddons,
}: {
  onOpenMedia: (media: MediaPreview, preferredVideoId?: string | null) => void
  onOpenAddons: () => void
}) {
  const catalogs = useQuery(catalogsQuery())
  const continueWatching = useQuery(continueWatchingQuery(12))
  const lists = useQuery(listsQuery())
  const browseLayout = useQuery(browseLayoutQuery())

  const listItems = useQueries({
    queries: (lists.data ?? []).map((list) => listItemsQuery(list.id)),
  })

  const listItemsByListId = Object.fromEntries(
    (lists.data ?? []).map((list, index) => [list.id, listItems[index]]),
  )

  const candidates = buildBrowseRowCandidates(catalogs.data ?? [], lists.data ?? [])
  const layout = normalizeBrowseLayout(browseLayout.data ?? createDefaultBrowseLayout())
  const rows = withoutTopRows(resolveVisibleBrowseRows(candidates, layout.pages.home), layout, candidates)

  const top = useTopOfHome(browseLayout.data ? layout : null, isAwaited(catalogs) || isAwaited(lists) ? null : candidates)
  const continueItems = continueWatching.data ?? []
  const parts = [
    { query: catalogs, title: 'Couldn’t load catalogs' },
    { query: lists, title: 'Couldn’t load your lists' },
    { query: browseLayout, title: 'Couldn’t load your layout' },
  ]
  const queries: UseQueryResult[] = [catalogs, lists, browseLayout, continueWatching]
  const hasNothing = queries.every(query => query.data === undefined)
  const isLoading = queries.some(query => hasNothing ? query.isLoading : isAwaited(query)) || listItems.some(isAwaited)
  const continueStandIn = isMissing(continueWatching) ? <ErrorState title="Couldn’t load" onRetry={() => void continueWatching.refetch()} /> : continueWatching.isLoading ? <Skeleton className="h-24 rounded-md" /> : null
  const showContinueWatching = Boolean(continueItems.length || continueStandIn) && rows.some(row => row.kind === 'continue')
  // Only when everything answered: without the catalogs we cannot tell a new account from a failed request.
  const showSetup = !isLoading && [lists, browseLayout].every(query => query.data) && [catalogs, continueWatching, ...listItems].every(query => query.data?.length === 0)

  if (hasNothing && !isLoading) return <ErrorState title="Couldn’t load Home" onRetry={() => queries.forEach(query => void query.refetch())} />

  return (
    <div className={pageStack}>
      {isLoading ? (
        <HomeSkeleton />
      ) : null}
      {showSetup ? (
        <EmptyState
          title="Add an addon to get started"
          body="Install an addon to get catalogs, streams, and metadata to start browsing."
          action={
            <Button size="sm" type="button" onClick={onOpenAddons}>
              Open Addons
            </Button>
          }
        />
      ) : null}

      {!isLoading && !showSetup ? <div className={showContinueWatching && top.shown ? 'home-top' : undefined}>
        {top.shown ? <FeaturedTitles films={top.films} loading={top.loading} failed={top.failed} onRetry={top.retry} rotate={layout.hero?.rotate} onOpen={onOpenMedia} /> : null}
        {showContinueWatching ? <ContinuePanel items={continueItems} onOpen={onOpenMedia}>{continueStandIn}</ContinuePanel> : null}
      </div> : null}
      {isLoading ? null : parts.map(({ query, title }) => isMissing(query) ? <ErrorState key={title} title={title} onRetry={() => void query.refetch()} /> : null)}
      {!isLoading && (catalogs.isLoading || lists.isLoading) ? <PosterSkeletonRow /> : null}
      {!isLoading && !showSetup ? (
        <BrowseSections
          rows={rows.filter(row => row.kind !== 'continue')}
          listItemsByListId={listItemsByListId}
          onOpenMedia={onOpenMedia}
        />
      ) : null}
    </div>
  )
}
