import { useDeviceStore } from '@/store/device-store'
import { useQueries, useQuery } from '@tanstack/react-query'

import { browseLayoutQuery, catalogsQuery, continueWatchingQuery, listItemsQuery, listsQuery } from '@/api/queries'
import type { MediaPreview } from '@/api/types'
import { EmptyState, ErrorState, HomeSkeleton, PosterSkeletonRow } from '@/components/status'
import { Button } from '@/components/ui/button'
import { pageStack } from '@/lib/styles'

import { ContinuePanel } from './continue-panel'
import { FeaturedFilm, FeaturedTitles } from './featured-film'
import { readMadeForYou } from '@/features/for-you/preferences'
import { usePicks } from '@/features/for-you/use-picks'
import { BrowseSections } from './browse-sections'
import { buildBrowseRowCandidates, createDefaultBrowseLayout, normalizeBrowseLayout, resolveVisibleBrowseRows } from './browse-layout'

export function HomePage({
  onOpenMedia,
  onOpenSettings,
}: {
  onOpenMedia: (media: MediaPreview, preferredVideoId?: string | null) => void
  onOpenSettings: () => void
}) {
  const tvMode = useDeviceStore(state => state.tvMode)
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
  const rows = resolveVisibleBrowseRows(candidates, layout.pages.home)

  const forYou = usePicks(!tvMode && Boolean(browseLayout.data) && readMadeForYou(layout).topOfHome === 'auto')
  const picks = forYou.picks.filter(item => item.background || item.poster)
  const heroRow = candidates.find(row => row.key === layout.hero?.source)
  const heroEntry = heroRow?.catalogEntry ?? catalogs.data?.[0]
  const heroList = heroRow?.list ? listItemsByListId[heroRow.list.id] ?? [] : null
  const heroItems: MediaPreview[] = (heroList ?? []).map(item => ({ id: item.media_id, type: item.media_type, name: item.title, poster: item.poster ?? undefined, raw: item.meta ?? {} }))
  const showHero = !layout.hero?.hidden && Boolean(forYou.isLoading || picks.length || (heroList ? heroItems.length : heroEntry))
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

  if (tvMode) return <div className="tv-home">
    <header><p className="tv-eyebrow">Your next watch</p><h1>Make yourself comfortable.</h1></header>
    {errorState}
    {isLoading ? <div data-tv-loading role="status" aria-label="Loading your library" className="grid gap-6"><PosterSkeletonRow /><PosterSkeletonRow /></div> : null}
    {showSetup ? <EmptyState title="Your library starts here" body="Add a catalog in Settings to start browsing." action={<Button onClick={onOpenSettings}>Open Settings</Button>} /> : null}
    {!isLoading && !showSetup ? <BrowseSections rows={[...rows.filter(row => row.kind === 'continue'), ...rows.filter(row => row.kind !== 'continue')]} continueItems={continueItems} listItemsByListId={listItemsByListId} onOpenMedia={onOpenMedia} /> : null}
  </div>

  return (
    <div className={pageStack}>
      {errorState}

      {isLoading ? (
        <HomeSkeleton />
      ) : null}
      {showSetup ? (
        <EmptyState
          title="Go to Settings to add addons"
          body="Install an addon to get catalogs, streams, and metadata to start browsing."
          action={
            <Button size="sm" type="button" onClick={onOpenSettings}>
              Open Settings
            </Button>
          }
        />
      ) : null}

      {!isLoading && !showSetup ? <div className={showContinueWatching && showHero ? 'home-top' : undefined}>
        {showHero ? forYou.isLoading || picks.length ? <FeaturedTitles key="picks" picks items={picks} loading={forYou.isLoading} rotate={layout.hero?.rotate} onOpen={onOpenMedia} /> : heroList ? <FeaturedTitles items={heroItems} rotate={layout.hero?.rotate} onOpen={onOpenMedia} /> : heroEntry ? <FeaturedFilm key={layout.hero?.source ?? 'auto'} entry={heroEntry} rotate={layout.hero?.rotate} onOpen={onOpenMedia} /> : null : null}
        {showContinueWatching ? <ContinuePanel items={continueItems} onOpen={onOpenMedia} /> : null}
      </div> : null}
      {!isLoading && !showSetup ? (
        <BrowseSections
          rows={rows.filter(row => row.kind !== 'continue')}
          continueItems={continueItems}
          listItemsByListId={listItemsByListId}
          onOpenMedia={onOpenMedia}
        />
      ) : null}
    </div>
  )
}
