import { useExternalLaunch } from './features/media/detail/use-external-launch'
/* eslint-disable react-refresh/only-export-components */
import {
  Navigate,
  redirect,
  createRootRoute,
  createRoute,
  createRouter,
  defaultParseSearch,
  useLocation,
  useMatches,
  useNavigate,
} from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Suspense, useMemo, useState } from 'react'
import { openExternalPlayback, externalPlayers } from '@/features/media/detail/external-players'
import { getStreamUrl } from '@/features/media/detail/stream-playback'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { SettingsSelect } from '@/components/ui/settings-select'
import { readPlaybackSession, savePlaybackSession } from '@/features/media/detail/playback-session'

import { episodesQuery, metaQuery, playbackPreferencesQuery, queryKeys } from '@/api/queries'
import type { MediaPreview } from '@/api/types'
import { AppShell } from '@/features/app-shell/app-shell'
import type { NavPath } from '@/features/app-shell/nav-items'
import { ErrorState } from '@/components/status'
import { ProtectedRoute } from '@/features/app-shell/protected-route'
import { AuthPage } from '@/features/auth/auth-pages'
import { discoverSearchSchema, type DiscoverSearch } from '@/features/catalog/discover'
import { forgetRemembered } from '@/features/channels/opened-channel'
import { HomePage } from '@/features/catalog/home-page'
import { DetailShellSkeleton } from '@/features/media/detail/detail-skeleton'
import { StreamPlaybackPage } from '@/features/media/detail/stream-playback-page'
import type { PlaybackTarget, PlayableStream } from '@/features/media/detail'
import {
  nextSeriesSearchState,
  preferredEpisodeIdFromSearch,
  type SeriesSearchState,
} from '@/features/media/detail/series-url-state'
import { WatchlistAddButton } from '@/features/watchlists/watchlist-add-button'
import { lazyPage } from '@/lib/lazy-page'
import { useAppStore } from '@/store/app-store'

// Home, sign-in and the app frame load first. These follow while the browser is idle.
// StreamPlaybackPage is not one of them: its opening screen must be the first thing shown, and it loads the player itself.
const MediaDetailPage = lazyPage(() => import('@/features/media/detail').then(module => module.MediaDetailPage))
const SearchPage = lazyPage(() => import('@/features/catalog/search-page').then(module => module.SearchPage))
const DiscoverPage = lazyPage(() => import('@/features/catalog/discover-page').then(module => module.DiscoverPage))
const WatchlistsPage = lazyPage(() => import('@/features/watchlists/watchlists-page').then(module => module.WatchlistsPage))
const SettingsArea = lazyPage(() => import('@/features/settings/settings-area').then(module => module.SettingsArea))
// Only for those who open it: not preloaded, so other pages carry none of it.
const ChannelsArea = lazyPage(() => import('@/features/channels/channels-area').then(module => module.ChannelsArea))

export async function preloadPages() {
  for (const page of [MediaDetailPage, SearchPage, DiscoverPage, WatchlistsPage, SettingsArea]) {
    // A failed preload is tried again when the page is opened.
    await page.preload().catch(() => {})
  }
}

const rootRoute = createRootRoute()

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => { throw redirect({ to: useAppStore.getState().token ? '/home' : '/login', replace: true }) },
})

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: () => <AuthRoute mode="login" />,
})

const registerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/register',
  component: () => <AuthRoute mode="register" />,
})

const inviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/invite/$code',
  component: InviteRoute,
})

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/home',
  component: () => (
    <BrowseRoute label="home page">
      {(openMedia, navigate) => (
        <HomePage
          onOpenMedia={openMedia}
          onOpenAddons={() => navigate({ to: '/settings/addons' })}
        />
      )}
    </BrowseRoute>
  ),
})

const searchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/search',
  component: () => (
    <BrowseRoute label="search page">
      {(openMedia) => <SearchPage onOpenMedia={openMedia} />}
    </BrowseRoute>
  ),
})

const watchlistsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/watchlists',
  component: () => (
    <BrowseRoute label="watchlists page">
      {(openMedia) => <WatchlistsPage onOpenMedia={openMedia} />}
    </BrowseRoute>
  ),
})

const discoverRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/discover',
  validateSearch: search => discoverSearchSchema.parse(search),
  component: DiscoverRoute,
})
const moviesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/movies', component: () => <Navigate to="/discover" search={{ type: 'movie' }} replace /> })
const seriesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/series', component: () => <Navigate to="/discover" search={{ type: 'series' }} replace /> })
function DiscoverRoute() {
  const search = discoverRoute.useSearch()
  const navigate = useNavigate()
  const change = (search: DiscoverSearch, options?: { replace?: boolean }) => {
    void navigate({ to: '/discover', search, ...options })
    // The history library joins changes made together, so opening a title next would drop this one.
    router.history.flush()
  }
  return <BrowseRoute label="Discover page">{openMedia => <DiscoverPage search={search} onChange={change} onOpenMedia={openMedia} />}</BrowseRoute>
}

// The page is rebuilt when the path changes, so moving between channels or into time slots only changes the search.
type ChannelsSearch = { channel?: string; start?: true; slots?: true; add?: 'mix' | 'lists' | 'titles' }
const channelsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/channels', component: () => <ChannelsRoute /> })
const channelRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/channels/$',
  validateSearch: (search: Record<string, unknown>): ChannelsSearch => ({ channel: typeof search.channel === 'string' ? search.channel : undefined, start: search.start === true || undefined, slots: search.slots === true || undefined, add: search.add === 'mix' || search.add === 'lists' || search.add === 'titles' ? search.add : undefined }),
  component: () => <ChannelsRoute path={channelRoute.useParams()._splat} search={channelRoute.useSearch()} />,
})
function ChannelsRoute({ path = '', search = {} }: { path?: string; search?: ChannelsSearch }) {
  const navigate = useNavigate()
  const openMedia = useOpenMedia()
  const openDetails: typeof openMedia = (media, video) => {
    if (search.start) {
      // Coming back to this address would start the programme over again.
      void navigate({ to: '/channels/$', params: { _splat: path }, search: { ...search, start: undefined }, replace: true })
      router.history.flush()
    }
    openMedia(media, video)
  }
  return <ProtectedRoute>{() => <AppShell activePath="/channels" hideNavigation={path === 'watch'} className="channels-page p-0 max-[800px]:p-0" label="channels page" onNavigate={to => navigate({ to })}>
    <ChannelsArea path={path} {...search} onOpenMedia={openDetails} />
  </AppShell>}</ProtectedRoute>
}

const settingsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/settings', component: SettingsRoute })
// SettingsRoute draws the page itself, so its frame stays in place from one page to the next.
const settingsRoutes = [
  createRoute({ getParentRoute: () => settingsRoute, path: '/', beforeLoad: async ({ location }) => {
    if (!location.hash) return
    // Links into the old one-page settings.
    const { fromHash } = await import('@/features/settings/settings-index')
    const link = fromHash(location.hash)
    if (link) throw redirect({ to: `/settings/${link.page}`, hash: link.id, replace: true })
  } }),
  createRoute({ getParentRoute: () => settingsRoute, path: '/home' }),
  createRoute({ getParentRoute: () => settingsRoute, path: '/playback' }),
  createRoute({ getParentRoute: () => settingsRoute, path: '/playback/fine-tuning' }),
  createRoute({ getParentRoute: () => settingsRoute, path: '/subtitles' }),
  createRoute({ getParentRoute: () => settingsRoute, path: '/subtitles/exact' }),
  createRoute({ getParentRoute: () => settingsRoute, path: '/addons' }),
  createRoute({ getParentRoute: () => settingsRoute, path: '/account' }),
  createRoute({ getParentRoute: () => settingsRoute, path: '/device' }),
  // Links from before settings had their own pages.
  createRoute({ getParentRoute: () => settingsRoute, path: '/plugins', beforeLoad: () => { throw redirect({ to: '/settings/addons', replace: true }) } }),
  createRoute({ getParentRoute: () => settingsRoute, path: '/account/add-addon', beforeLoad: () => { throw redirect({ to: '/settings/addons', hash: 'add-addon', replace: true }) } }),
] as const

const mediaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/media/$type/$id',
  validateSearch: (search: Record<string, unknown>): { playback?: string; videoId?: string; episode?: string; season?: string; from?: string; manual?: boolean } => ({
    manual: search.manual === true ? true : undefined,
    playback: stringSearchParam(search.playback),
    videoId: stringSearchParam(search.videoId),
    episode: stringSearchParam(search.episode),
    season: stringSearchParam(search.season),
    from: stringSearchParam(search.from),
  }),
  component: MediaRoute,
})

const routeTree = rootRoute.addChildren([
  indexRoute,
  loginRoute,
  registerRoute,
  inviteRoute,
  homeRoute,
  searchRoute,
  watchlistsRoute,
  discoverRoute,
  channelsRoute,
  channelRoute,
  moviesRoute,
  seriesRoute,
  settingsRoute.addChildren(settingsRoutes),
  mediaRoute,
])

export const router = createRouter({ routeTree, scrollRestoration: true })
// Whoever goes to any other page has left the channel they were watching in another app. Loading a page early doesn't come through here.
router.subscribe('onBeforeLoad', ({ toLocation }) => { if (toLocation.pathname !== '/channels/watch') forgetRemembered() })

declare module '@tanstack/react-router' {
  interface HistoryState {
    settingVisit?: number
  }
  interface Register {
    router: typeof router
  }
}

function InviteRoute() {
  const { code } = inviteRoute.useParams()
  return <AuthRoute key={code} mode="register" inviteCode={code} />
}

function AuthRoute({ mode, inviteCode }: { mode: 'login' | 'register'; inviteCode?: string }) {
  const token = useAppStore((state) => state.token)
  const navigate = useNavigate()

  if (token) {
    return <Navigate to="/home" replace />
  }

  return (
    <AuthPage
      mode={mode}
      inviteCode={inviteCode}
      onModeChange={(nextMode) => {
        navigate({ to: nextMode === 'login' ? '/login' : '/register' })
      }}
    />
  )
}

function SettingsRoute() {
  const navigate = useNavigate()
  const page = useMatches({ select: matches => matches.at(-1)?.pathname.replace(/^\/settings\/?|\/$/g, '') ?? '' })

  return (
    <ProtectedRoute>
      {() => (
        <AppShell activePath="/settings" label="settings page" onNavigate={(path) => navigate({ to: path })}>
          <SettingsArea page={page} />
        </AppShell>
      )}
    </ProtectedRoute>
  )
}

/** Opens a title's page from a card: its name and artwork show at once, and its details are asked for with the click. */
function useOpenMedia() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  return (media: MediaPreview, preferredVideoId: string | null = null) => {
    queryClient.setQueryData(queryKeys.openedMedia(media.type, media.id), { ...media, raw: { id: media.id, type: media.type, background: media.background } })
    // Ask for the details with the click. Streams wait for the page, which knows what the viewer chose.
    void queryClient.prefetchQuery(metaQuery(media.type, media.id))
    if (media.type === 'series') void queryClient.prefetchQuery(episodesQuery(media.id, useAppStore.getState().activeProfileId))
    navigate({
      to: '/media/$type/$id',
      params: {
        type: media.type,
        id: media.id,
      },
      search: {
        // The page may have changed its own address in this same click.
        from: router.latestLocation.href,
        manual: undefined,
        videoId: undefined,
        episode: preferredVideoId || undefined,
        season: undefined,
      },
    })
  }
}

function BrowseRoute({
  children,
  label,
}: {
  children: (
    openMedia: (media: MediaPreview, preferredVideoId?: string | null) => void,
    navigate: ReturnType<typeof useNavigate>,
  ) => React.ReactNode
  label: string
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const openMedia = useOpenMedia()

  return (
    <ProtectedRoute>
      {() => (
        <AppShell
          activePath={location.pathname}
          label={label}
          onNavigate={(path) => navigate({ to: path })}
        >
          {children(openMedia, navigate)}
        </AppShell>
      )}
    </ProtectedRoute>
  )
}

function MediaRoute() {
  const playbackPrefs = useQuery(playbackPreferencesQuery)
  const externalLaunch = useExternalLaunch()
  const { failure: launchFailure, setFailure: setLaunchFailure } = externalLaunch
  const [chosenPlayer, setChosenPlayer] = useState("vlc")
  const navigate = useNavigate()
  const { type, id } = mediaRoute.useParams()
  const { videoId, episode, season, from, playback } = mediaRoute.useSearch()
  const session = useMemo(() => readPlaybackSession(playback, type, id), [playback, type, id])
  const selectedStream = session?.stream
  const selectedPlaybackTarget = session?.target
  const routeMedia = useQuery(metaQuery(type, id, true))
  const selectedMedia = mediaPreviewFromParams(type, id)
  // Show the card the viewer just opened while its metadata loads.
  const queryClient = useQueryClient()
  const opened = queryClient.getQueryData<MediaPreview>(queryKeys.openedMedia(type, id))
  const knownMedia = mediaPreviewFromMeta(opened ?? selectedMedia, routeMedia.data) ?? opened
  const displayMedia = knownMedia ?? selectedMedia
  const isLoadingMediaDetails = routeMedia.isLoading && !opened
  const detailsLoading = routeMedia.isFetching && (!routeMedia.data || 'partial' in routeMedia.data)
  // Joins the request already under way, so a title saved early is stored with everything the addon says about it.
  const loadDetails = () => queryClient.fetchQuery(metaQuery(type, id)).then(data => mediaPreviewFromMeta(displayMedia, data) ?? displayMedia, () => displayMedia)
  const backPath = browsePath(from?.split('?')[0])
  const fromSearch: Record<string, unknown> = from?.includes('?') ? defaultParseSearch(from.slice(from.indexOf('?'))) : {}
  const backSearch = backPath === '/discover' ? discoverSearchSchema.parse(fromSearch) : undefined
  const watching = from?.startsWith('/channels/watch?') ? stringSearchParam(fromSearch.channel) : undefined
  const goBack = () => watching ? navigate({ to: '/channels/$', params: { _splat: 'watch' }, search: { channel: watching } }) : navigate({ to: backPath, search: backSearch })

  const detailSkeleton = <DetailShellSkeleton onBack={goBack} />

  const playStream = (stream: PlayableStream, target: PlaybackTarget) => {
    externalLaunch.dismiss()
    if (!playbackPrefs.data) {
      setLaunchFailure({ stream, message: 'Playback preferences are not ready. Choose a player below or try again.' }); return
    }
    if (playbackPrefs.data.stream_action === 'external') {
      const url = getStreamUrl(stream)
      if (!url) { setLaunchFailure({ stream, message: 'This source has no link to play.' }); return }
      externalLaunch.launch(stream, () => openExternalPlayback(url, playbackPrefs.data!))
      return
    }
    const key = savePlaybackSession(stream, target)
    void navigate({ to: '/media/$type/$id', params: { type, id }, search: previous => ({ ...previous, manual: true, playback: key, episode: target.videoId ?? undefined, season: target.episodeContext?.season?.toString() }), replace: Boolean(playback) })
  }

  const updateSeriesSelection = ({
    season: nextSeason,
    episodeId,
  }: {
    season: number | null
    episodeId: string | null
  }) => {
    navigate({
      to: '/media/$type/$id',
      params: { type, id },
      search: (previous) => ({
        videoId: undefined,
        ...nextSeriesSearchState(previous as SeriesSearchState, nextSeason, episodeId),
        manual: undefined,
      }),
      replace: true,
    })
  }

  return (
    <ProtectedRoute>
      {() => (
        <AppShell
          activePath={backPath}
          hideNavigation={Boolean(selectedStream)}
          className="p-0 max-[800px]:p-0"
          label={knownMedia ? `${knownMedia.name} page` : 'Title page'}
          onNavigate={(path) => navigate({ to: path })}
        >
          <Dialog open={Boolean(launchFailure)} onOpenChange={open => { if (!open) externalLaunch.dismiss() }}>
            <DialogContent><DialogTitle>Open source</DialogTitle><DialogDescription>{launchFailure?.message}</DialogDescription>
              <SettingsSelect aria-label="External player" value={chosenPlayer} onValueChange={value => { setChosenPlayer(value); externalLaunch.clearMessage() }}>{externalPlayers.filter(player => player.id !== 'custom').map(player => <option key={player.id} value={player.id}>{player.label}</option>)}</SettingsSelect>
              <Button onClick={() => {
                const url = launchFailure ? getStreamUrl(launchFailure.stream) : null
                if (!url) return
                const next = { stream_action: 'external', external_player_template: playbackPrefs.data?.external_player_template ?? 'vlc://{url}', external_player_preset: chosenPlayer } satisfies import('@/api/types').PlaybackPreferences
                if (launchFailure) externalLaunch.launch(launchFailure.stream, () => openExternalPlayback(url, next), true)
              }}>Open player</Button>
              <Button variant="secondary" onClick={async () => {
                const url = launchFailure ? getStreamUrl(launchFailure.stream) : null
                if (!url) return
                try { await navigator.clipboard.writeText(url); setLaunchFailure(current => current ? { ...current, message: 'Link copied.' } : null) }
                catch { setLaunchFailure(current => current ? { ...current, message: 'Clipboard access is unavailable. Select the link below and copy it manually.' } : null) }
              }}>Copy link</Button>
              <textarea aria-label="Link" readOnly value={launchFailure ? getStreamUrl(launchFailure.stream) ?? "" : ""} className="w-full rounded-lg border p-3 text-sm" onFocus={event => event.currentTarget.select()} />
            </DialogContent>
          </Dialog>
          {selectedStream && selectedPlaybackTarget ? (
            <StreamPlaybackPage
              media={displayMedia}
              stream={selectedStream}
              target={selectedPlaybackTarget}
              onPlaybackChange={playStream}
              onBack={() => {
                void navigate({ to: '/media/$type/$id', params: { type, id }, search: previous => ({ ...previous, playback: undefined, manual: true }), replace: true })
              }}
            />
          ) : isLoadingMediaDetails ? detailSkeleton : (
            <Suspense fallback={detailSkeleton}><MediaDetailPage
              media={knownMedia ?? { ...selectedMedia, name: 'Title unavailable' }}
              detailsLoading={detailsLoading}
              preferredVideoId={preferredEpisodeIdFromSearch({ episode, videoId })}
              preferredSeason={season}
              onSeriesSelectionChange={updateSeriesSelection}
              onBack={goBack}
              onPlay={playStream}
              listAction={knownMedia ? <WatchlistAddButton media={knownMedia} loadDetails={detailsLoading ? loadDetails : undefined} />
                // Saving now would put a title without a name in a list.
                : <ErrorState error={routeMedia.error ?? new Error('Your addons returned no details for this title.')} onRetry={() => void routeMedia.refetch()} />}
            /></Suspense>
          )}
        </AppShell>
      )}
    </ProtectedRoute>
  )
}

function mediaPreviewFromParams(type: string, id: string): MediaPreview {
  return {
    id,
    type,
    name: id,
    raw: { id, type },
  }
}

function mediaPreviewFromMeta(media: MediaPreview, data: unknown): MediaPreview | null {
  const responses =
    data && typeof data === 'object' && 'responses' in data && Array.isArray(data.responses)
      ? data.responses
      : []

  for (const response of responses) {
    if (!response || typeof response !== 'object') {
      continue
    }

    const body = 'response' in response ? response.response : null
    const meta =
      body && typeof body === 'object' && 'meta' in body && body.meta && typeof body.meta === 'object'
        ? (body.meta as Record<string, unknown>)
        : null

    if (!meta) {
      continue
    }

    const metaId = stringValue(meta.id)
    const metaType = stringValue(meta.type)
    if (metaId && metaId !== media.id) {
      continue
    }
    if (metaType && metaType !== media.type) {
      continue
    }

    const name = stringValue(meta.name) ?? stringValue(meta.title) ?? media.name
    if (!name) {
      continue
    }

    return {
      id: metaId ?? media.id,
      type: metaType ?? media.type,
      name,
      poster: stringValue(meta.poster) ?? media.poster,
      releaseInfo: stringValue(meta.releaseInfo) ?? stringValue(meta.year) ?? media.releaseInfo,
      description: stringValue(meta.description) ?? media.description,
      raw: meta,
    }
  }

  return null
}

function browsePath(path: string | undefined): NavPath {
  if (path === '/channels/watch') return '/channels'
  return path === '/search' ||
    path === '/watchlists' ||
    path === '/discover' ||
    path === '/channels' ||
    path === '/settings'
    ? path
    : '/home'
}

function stringSearchParam(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : undefined
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : undefined
}
