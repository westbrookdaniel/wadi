import { useQueries, useQuery } from '@tanstack/react-query'

import { browseLayoutQuery, catalogsQuery, continueWatchingQuery, listItemsQuery, listsQuery } from '@/api/queries'
import type { MediaPreview } from '@/api/types'
import { EmptyState, ErrorState, HomeSkeleton } from '@/components/status'
import { Button } from '@/components/ui/button'
import { pageStack } from '@/lib/styles'

import { ContinuePanel } from './continue-panel'
import { FeaturedTitles } from './featured-film'
import { useTopOfHome, withoutTopRows } from './top-of-home'
import { BrowseSections } from './browse-sections'
import { buildBrowseRowCandidates, createDefaultBrowseLayout, normalizeBrowseLayout, resolveVisibleBrowseRows } from './browse-layout'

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
    (lists.data ?? []).map((list, index) => [list.id, listItems[index]?.data ?? []]),
  )

  const candidates = buildBrowseRowCandidates(catalogs.data ?? [], lists.data ?? [])
  const layout = normalizeBrowseLayout(browseLayout.data ?? createDefaultBrowseLayout())
  const rows = withoutTopRows(resolveVisibleBrowseRows(candidates, layout.pages.home), layout, candidates)

  const top = useTopOfHome(browseLayout.data ? layout : null, catalogs.isLoading || lists.isLoading ? null : candidates)
  const continueItems = continueWatching.data ?? []
  const hasCatalogs = Boolean(catalogs.data?.length)
  const hasContinueWatching = Boolean(continueItems.length)
  const showContinueWatching = hasContinueWatching && rows.some(row => row.kind === 'continue')
  const hasWatchlistContent = Object.values(listItemsByListId).some((items) => items.length > 0)
  const isLoading =
    catalogs.isLoading ||
    continueWatching.isLoading ||
    lists.isLoading ||
    browseLayout.isLoading ||
    listItems.some((query) => query.isLoading)
  const failed = [catalogs, continueWatching, lists, browseLayout, ...listItems].filter(query => query.error)
  const errorState = failed.length ? <ErrorState error={failed[0].error} onRetry={() => failed.forEach(query => void query.refetch())} /> : null
  // Without the catalogs we cannot tell a new account from a failed request.
  const showSetup = !isLoading && !failed.length && !hasContinueWatching && !hasCatalogs && !hasWatchlistContent

  return (
    <div className={pageStack}>
      {errorState}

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
        {top.shown ? <FeaturedTitles films={top.films} loading={top.loading} failed={top.failed} rotate={layout.hero?.rotate} onOpen={onOpenMedia} /> : null}
        {showContinueWatching ? <ContinuePanel items={continueItems} onOpen={onOpenMedia} /> : null}
      </div> : null}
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
