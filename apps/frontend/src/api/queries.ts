import { episodeCatalogSchema } from '@/features/media/detail/episode-catalog'
import { resetDeviceOverride, devicePlayback, saveDevicePlayback, devicePlayer, rememberSubtitleStyle, rememberedSubtitleStyle, subtitleStyleOf, deviceOverride, saveDeviceOverride } from '@/store/playback-settings'
import { stringValue } from '@/lib/utils'
import { useAppStore } from '@/store/app-store'
import type { PlayerOverride, PlayerPreferences, SubtitleInfo, SubtitleStyle, WatchProgressRequest } from './types'
import { queryOptions, type QueryClient, type UseQueryResult } from '@tanstack/react-query'

import { ApiError, apiRequest } from '@/api/client'
import type {
  AddonRecord,
  AddonPreview,
  ApiListResponse,
  ApiResponses,
  AuthResponse,
  VerificationRequired,
  BrowseLayout,
  CatalogEntry,
  ContinueWatchingItem,
  Invite,
  ListItem,
  MediaPreview,
  NewInvite,
  Picks,
  PlaybackPreferences,
  Profile,
  StreamInfo,
  User,
  UserList,
  WatchDataResponse,
  WatchState,
  WatchStateRequest,
} from '@/api/types'
import { libraryChangedAt, markLibraryChanged, setKnownTitle } from './known-titles'

export function scopedKey<const T extends readonly unknown[]>(key: T) {
  const { authRevision, activeProfileId } = useAppStore.getState()
  return [...key, { authRevision, profileId: activeProfileId }] as const
}

/** Has nothing to show, because it failed or waits for a connection. When only a refresh failed, what was there stays. */
export const isMissing = (query: Pick<UseQueryResult, 'isLoadingError' | 'isPending' | 'isPaused'>) => query.isLoadingError || query.isPending && query.isPaused

/** For requests that watch, save or dismiss something: the next page asks for picks again. */
const libraryChanged = <T>(request: Promise<T>, title?: { type: string; id: string }, known = true) => request
  .then(result => { if (title) setKnownTitle(title, known); return result })
  .finally(markLibraryChanged)

export const queryKeys = {
  get playerDefaults() { return scopedKey(['player-defaults']) },
  playerOverride: (type: string, id: string, profileId = useAppStore.getState().activeProfileId) => scopedKey(['player-override', type, id, profileId]),
  subtitles: (type: string, id: string, context: Record<string, string> = {}) => scopedKey(['subtitles', type, id, context]),
  get me() { return scopedKey(['me']) },
  get addons() { return scopedKey(['addons']) },
  get catalogs() { return scopedKey(['catalogs']) },
  catalog: (type: string, id: string, extras: Record<string, string> = {}) =>
    scopedKey(['catalog', type, id, extras]),
  get lists() { return scopedKey(['lists']) },
  listItems: (listId: string | null) => scopedKey(['list-items', listId]),
  meta: (type: string, id: string) => scopedKey(['meta', type, id]),
  streams: (type: string, id: string) => scopedKey(['streams', type, id]),
  watchData: (type: string, id: string) => scopedKey(['watch-data', type, id]),
  continueWatching: (limit = 20) => scopedKey(['continue-watching', limit]),
  // The card a viewer opened, shown on the detail page until its metadata arrives.
  openedMedia: (type: string, id: string) => scopedKey(['opened-media', type, id]),
  episodeLibrary: (listId: string) => scopedKey(['lists', 'episode-library', listId]),
  get bell() { return scopedKey(['new-episodes']) },
  get browseLayout() { return scopedKey(['browse-layout']) },
  get picks() { return scopedKey(['picks']) },
  similar: (type: string, id: string) => scopedKey(['similar', type, id]),
  person: (name: string) => scopedKey(['person', name]),
  get profiles() { return scopedKey(['profiles']) },
  get invites() { return scopedKey(['invites']) },
  playbackPreferences: ['playback-preferences'] as const,
}

export const meQuery = (enabled: boolean) =>
  queryOptions({
    queryKey: queryKeys.me,
    queryFn: ({ signal }) => apiRequest<User>('/api/auth/me', { signal }),
    enabled,
    retry: false,
  })

export const addonsQuery = () => queryOptions({
  queryKey: queryKeys.addons,
  queryFn: async ({ signal }) => {
    const data = await apiRequest<ApiListResponse<AddonRecord>>('/api/addons', { signal })
    return data.items
  },
})

// Rows and metadata from addons rarely change, and each refresh asks the provider again.
// An empty or partly failed answer is tried again sooner.
const ADDON_CONTENT_STALE_TIME = 5 * 60 * 1000
const SHORT_STALE_TIME = 30 * 1000

/** Call after addons are added, removed, reordered or configured. */
export function refreshAddonContent(client: QueryClient) {
  return Promise.all([queryKeys.addons, queryKeys.catalogs, ['catalog'], ['meta'], ['episodes'], ['similar'], ['person'], ['lists', 'episode-library']]
    .map(queryKey => client.invalidateQueries({ queryKey })))
}

export const catalogsQuery = () => queryOptions({
  queryKey: queryKeys.catalogs,
  queryFn: async ({ signal }) => {
    const data = await apiRequest<ApiListResponse<CatalogEntry>>('/api/catalogs', { signal })
    return data.items
  },
})

export const listsQuery = () => queryOptions({
  queryKey: queryKeys.lists,
  queryFn: async ({ signal }) => {
    const data = await apiRequest<ApiListResponse<UserList>>('/api/lists', { signal })
    return data.items
  },
})

export const listItemsQuery = (listId: string | null) =>
  queryOptions({
    queryKey: queryKeys.listItems(listId),
    queryFn: async ({ signal }) => {
      const data = await apiRequest<ApiListResponse<ListItem>>(`/api/lists/${listId}/items`, { signal })
      return data.items
    },
    enabled: Boolean(listId),
  })

export const catalogQuery = (
  contentType: string,
  catalogId: string,
  extras: Record<string, string> = {},
  enabled = true,
) =>
  queryOptions({
    queryKey: queryKeys.catalog(contentType, catalogId, extras),
    queryFn: ({ signal }) => fetchCatalogItems(contentType, catalogId, extras, signal),
    enabled,
    staleTime: query => query.state.data?.length ? ADDON_CONTENT_STALE_TIME : SHORT_STALE_TIME,
  })

export async function fetchCatalogItems(contentType: string, catalogId: string, extras: Record<string, string> = {}, signal?: AbortSignal) {
  const search = new URLSearchParams(extras)
  const suffix = search.size ? `?${search.toString()}` : ''
  const data = await apiRequest<ApiResponses<{ metas?: unknown[] }>>(`/api/catalog/${encodeURIComponent(contentType)}/${encodeURIComponent(catalogId)}${suffix}`, { signal })
  if (!data.responses.length && data.errors?.length) throw new Error('This catalog could not be loaded. Please try again.')
  return flattenMediaResponses(data, contentType)
}

export const metaQuery = (contentType: string, mediaId: string, enabled = true) =>
  queryOptions({
    queryKey: queryKeys.meta(contentType, mediaId),
    queryFn: ({ signal }) => apiRequest<ApiResponses>(`/api/meta/${encodeURIComponent(contentType)}/${encodeURIComponent(mediaId)}`, { signal }),
    enabled,
    staleTime: query => query.state.data?.responses.length && !query.state.data.errors?.length ? ADDON_CONTENT_STALE_TIME : SHORT_STALE_TIME,
  })

export const episodesQuery = (mediaId: string, profileId: string | null) => queryOptions({
  queryKey: scopedKey(['episodes', mediaId, profileId]),
  queryFn: async ({ signal }) => episodeCatalogSchema.parse(await apiRequest<unknown>('/api/episodes/series/' + encodeURIComponent(mediaId), { signal })),
  enabled: Boolean(mediaId && profileId),
  staleTime: 60_000,
})

export const streamsQuery = (contentType: string, mediaId: string, enabled = true, addonId?: string) =>
  queryOptions({
    queryKey: [...queryKeys.streams(contentType, mediaId), ...(addonId ? [addonId] : [])],
    retry: false,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const data = await apiRequest<ApiResponses<{ streams?: StreamInfo[] }>>(
        `/api/streams/${encodeURIComponent(contentType)}/${encodeURIComponent(mediaId)}${addonId ? `?addon_id=${encodeURIComponent(addonId)}` : ''}`,
        { signal },
      )
      if (!data.responses.some(item => item.response.streams?.length) && data.errors?.length) throw new Error(data.errors.map(failure => failure.error).join(' '))
      return data.responses.flatMap((item) =>
        (item.response.streams ?? []).map((stream) => ({ ...stream, addon_id: item.addon_id })),
      )
    },
    enabled,
  })

export const watchDataQuery = (
  contentType: string,
  mediaId: string,
  enabled = true,
) =>
  queryOptions({
    queryKey: queryKeys.watchData(contentType, mediaId),
    queryFn: ({ signal }) =>
      apiRequest<WatchDataResponse>(
        `/api/watch-data/${encodeURIComponent(contentType)}/${encodeURIComponent(mediaId)}`, { signal },
      ),
    enabled,
  })

export const continueWatchingQuery = (limit = 20) =>
  queryOptions({
    queryKey: queryKeys.continueWatching(limit),
    queryFn: async ({ signal }) => {
      let data: ApiListResponse<ContinueWatchingItem>
      try {
        data = await apiRequest<ApiListResponse<ContinueWatchingItem>>(
          `/api/continue-watching?limit=${limit}`, { signal },
        )
      } catch (error) {
        // A 404 here usually means the dev frontend is pointed at a backend that has not been restarted with the viewing-state routes.
        if (error instanceof ApiError && error.status === 404) {
          return []
        }
        throw error
      }
      return data.items
    },
    retry: (failureCount, error) => !(error instanceof ApiError && error.status === 404) && failureCount < 3,
  })

export const browseLayoutQuery = () => queryOptions({
  queryKey: queryKeys.browseLayout,
  queryFn: ({ signal }) => apiRequest<BrowseLayout>('/api/settings/browse-layout', { signal }),
})

/** The viewer's own date, not the server's. */
export function localDay(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

export const picksQuery = () => queryOptions({
  queryKey: queryKeys.picks,
  queryFn: ({ signal }) => apiRequest<Picks>(`/api/picks?day=${localDay()}`, { signal }),
  staleTime: ({ state }) => state.data?.day === localDay() && state.dataUpdatedAt > libraryChangedAt() ? 5 * 60_000 : 0,
  // Kept as long as the page is open, so the copy for the next visit always has them.
  gcTime: Infinity,
  retry: false,
})

export const refreshPicksQuery = () => queryOptions({
  queryKey: ['refresh', ...queryKeys.picks] as const,
  queryFn: () => apiRequest<Picks>('/api/picks/refresh', { method: 'POST', body: { day: localDay() } }),
  staleTime: 0,
  retry: false,
})

type TitleCard = Omit<MediaPreview, 'raw'>
const toPreview = (title: TitleCard): MediaPreview => ({ ...title, raw: { ...title } })
/** Titles like this one, that this viewer has not seen. */
export const similarQuery = (type: string, id: string) => queryOptions({
  queryKey: queryKeys.similar(type, id),
  queryFn: async ({ signal }) => (await apiRequest<ApiListResponse<TitleCard>>(`/api/titles/${encodeURIComponent(type)}/${encodeURIComponent(id)}/similar?day=${localDay()}`, { signal })).items.map(toPreview),
  staleTime: 30 * 60_000,
  retry: false,
})

const PERSON_TURNS = 5
/** What someone is in. The server looks up a few at a time, so this asks again until it has them all or has asked often enough. */
export const personQuery = (name: string) => {
  const queryKey = queryKeys.person(name)
  return queryOptions({
    queryKey,
    queryFn: async ({ client, signal }) => {
      const answer = await apiRequest<ApiListResponse<TitleCard> & { pending: number; failed: boolean }>(`/api/people/${encodeURIComponent(name)}/titles?day=${localDay()}`, { signal })
      const before = client.getQueryData<{ items: MediaPreview[]; pending: number; failed: boolean; turn: number }>(queryKey), going = before?.pending ? before : undefined, turn = (going?.turn ?? 0) + 1
      // Those on screen keep their place.
      const shown = going?.items ?? [], added = answer.items.filter(item => !shown.some(old => old.id === item.id && old.type === item.type)).map(toPreview)
      return { items: [...shown, ...added], failed: answer.failed, pending: turn < PERSON_TURNS ? answer.pending : 0, turn }
    },
    refetchInterval: ({ state }) => state.data?.pending && !state.error ? 50 : false,
    staleTime: 30 * 60_000,
    retry: false,
  })
}

const dismissalPath = (media: MediaPreview) => `/api/picks/dismissals/${encodeURIComponent(media.type)}/${encodeURIComponent(media.id)}`
export const dismissPick = (media: MediaPreview) => libraryChanged(apiRequest<null>(dismissalPath(media), { method: 'PUT' }), media)
export const restorePick = (media: MediaPreview) => libraryChanged(apiRequest<null>(dismissalPath(media), { method: 'DELETE' }), media, false)

export const profilesQuery = () => queryOptions({
  queryKey: queryKeys.profiles,
  queryFn: async ({ signal }) => {
    const data = await apiRequest<ApiListResponse<Profile>>('/api/profiles', { signal })
    return data.items
  },
})

export const playbackPreferencesQuery = queryOptions({
  queryKey: queryKeys.playbackPreferences,
  queryFn: () => devicePlayback(() => apiRequest<PlaybackPreferences>('/api/settings/playback')),
})

export function login(email: string, password: string) {
  return apiRequest<AuthResponse | VerificationRequired>('/api/auth/login', {
    method: 'POST',
    body: { email, password },
    token: null,
  })
}

export function register(email: string, password: string, invite?: string) {
  return apiRequest<AuthResponse | VerificationRequired>('/api/auth/register', {
    method: 'POST',
    body: { email, password, invite },
    token: null,
  })
}

export const verifyEmail = (challenge: string, code: string) =>
  apiRequest<AuthResponse>('/api/auth/verify-email', { method: 'POST', body: { challenge, code }, token: null })

/** Answers the same whether or not the account exists. Pass the challenge back to replace this page's own code. */
export const requestPasswordReset = (email: string, challenge?: string) =>
  apiRequest<{ challenge: string }>('/api/auth/password-reset', { method: 'POST', body: { email, challenge }, token: null })
export const resetPassword = (body: { email: string; challenge: string; code: string; password: string }) =>
  apiRequest<AuthResponse>('/api/auth/password-reset/confirm', { method: 'POST', body, token: null })

/** Whether a new account needs an invite, and who sent this one. */
export async function signupRules(invite: string | undefined, signal: AbortSignal): Promise<{ inviteRequired: boolean; invitedBy: string | null }> {
  if (!invite) return { inviteRequired: (await apiRequest<{ invite_required: boolean }>('/api/auth/signup', { token: null, signal })).invite_required, invitedBy: null }
  return { inviteRequired: true, invitedBy: (await apiRequest<{ invited_by: string | null }>('/api/auth/invite', { method: 'POST', body: { code: invite }, token: null, signal })).invited_by }
}

export const invitesQuery = () => queryOptions({
  queryKey: queryKeys.invites,
  queryFn: async ({ signal }) => (await apiRequest<ApiListResponse<Invite>>('/api/admin/invites', { signal })).items,
})
export const createInvite = (body: NewInvite) => apiRequest<Invite>('/api/admin/invites', { method: 'POST', body })
export const deleteInvite = (id: string) => apiRequest<null>(`/api/admin/invites/${id}`, { method: 'DELETE' })

export function logout() {
  return apiRequest<null>('/api/auth/logout', { method: 'POST' })
}

export function createProfile(name: string, avatarKey?: string, themeColor?: string | null) {
  return apiRequest<Profile>('/api/profiles', {
    method: 'POST',
    body: {
      name,
      avatar_key: avatarKey ?? 'avatar-1',
      theme_color: themeColor ?? null,
    },
  })
}

export function updateProfile(profileId: string, name: string, avatarKey?: string, themeColor?: string | null) {
  return apiRequest<Profile>(`/api/profiles/${profileId}`, {
    method: 'PUT',
    body: {
      name,
      avatar_key: avatarKey ?? 'avatar-1',
      theme_color: themeColor ?? null,
    },
  })
}

export function deleteProfile(profileId: string) {
  return apiRequest<null>(`/api/profiles/${profileId}`, { method: 'DELETE' })
}

export function selectProfile(profileId: string) {
  return apiRequest<{ active_profile_id: string }>('/api/profiles/select', {
    method: 'POST',
    body: { profile_id: profileId },
  })
}

export function installAddon(url: string) {
  return apiRequest<AddonRecord>('/api/addons/install', {
    method: 'POST',
    body: { url },
  })
}

export function previewAddon(url: string) {
  return apiRequest<AddonPreview>('/api/addons/preview', {
    method: 'POST',
    body: { url },
  })
}

export function configureAddon(addonId: string, config: Record<string, unknown>) {
  return apiRequest<AddonRecord>(`/api/addons/${addonId}/configure`, {
    method: 'POST',
    body: config,
  })
}

/** Asks the addon for its manifest now, and records whether it answered. */
export function checkAddon(addonId: string) {
  return apiRequest<AddonRecord>(`/api/addons/${addonId}/check`, { method: 'POST', body: {} })
}

export function deleteAddon(addonId: string) {
  return apiRequest<null>(`/api/addons/${addonId}`, { method: 'DELETE' })
}

export function createList(name: string, description?: string) {
  return apiRequest<UserList>('/api/lists', {
    method: 'POST',
    body: { name, description: description || null },
  })
}

export function updateList(listId: string, name: string, description?: string) {
  return apiRequest<UserList>(`/api/lists/${listId}`, {
    method: 'PUT',
    body: { name, description: description || null },
  })
}

export function deleteList(listId: string) {
  return apiRequest<null>(`/api/lists/${listId}`, { method: 'DELETE' })
}

export function addListItem(listId: string, media: MediaPreview) {
  return libraryChanged(apiRequest<ListItem>(`/api/lists/${listId}/items`, {
    method: 'POST',
    body: {
      media_type: media.type,
      media_id: media.id,
      title: media.name,
      poster: media.poster ?? null,
      release_info: media.releaseInfo ?? null,
      meta: media.raw,
    },
  }), media)
}

export function deleteListItem(listId: string, itemId: string) {
  return libraryChanged(apiRequest<null>(`/api/lists/${listId}/items/${itemId}`, { method: 'DELETE' }))
}

export function updateBrowseLayout(layout: BrowseLayout, profileId = useAppStore.getState().activeProfileId) {
  return apiRequest<BrowseLayout>('/api/settings/browse-layout', {
    method: 'PUT',
    body: layout,
    profileId,
    keepalive: true,
  })
}

export function setContinueDismissed(payload: Omit<WatchStateRequest, 'watched' | 'position_seconds'> & { dismissed: boolean }) {
  return apiRequest<null>('/api/continue-watching/dismissed', { method: 'PUT', body: payload })
}

/** Changes to one title, or one episode, are sent in the order they were made. */
export const watchScope = (mediaType: string, mediaId: string, videoId: string | null) => ({ id: JSON.stringify([useAppStore.getState().activeProfileId, mediaType, mediaId, videoId]) })

export function setWatchState(payload: WatchStateRequest) {
  return libraryChanged(apiRequest<WatchState>('/api/watch-state', {
    method: 'PUT',
    body: payload,
  }), payload.watched || payload.position_seconds ? { type: payload.media_type, id: payload.media_id } : undefined)
}

export function updatePlaybackPreferences(payload: PlaybackPreferences) {
  return saveDevicePlayback(payload)
}

/** What was watched of a title has changed: everything that shows it asks again. */
export function refreshWatched(client: QueryClient, mediaType: string, mediaId: string) {
  for (const queryKey of [['episodes', mediaId], queryKeys.watchData(mediaType, mediaId), queryKeys.continueWatching(20), queryKeys.continueWatching(12), scopedKey(['channels'])]) void client.invalidateQueries({ queryKey })
}

export function findWatchState(data: WatchDataResponse | undefined, videoId: string | null) {
  return data?.items.find((item) => (item.video_id ?? null) === videoId)
}

export function defaultWatchState(mediaType: string, mediaId: string, videoId: string | null): WatchState {
  return {
    media_type: mediaType,
    media_id: mediaId,
    video_id: videoId,
    watched: false,
    position_seconds: 0,
    duration_seconds: null,
    updated_at: null,
  }
}

function flattenMediaResponses(
  data: ApiResponses<{ metas?: unknown[] }>,
  fallbackType: string,
): MediaPreview[] {
  return data.responses.flatMap((entry) =>
    (entry.response.metas ?? []).flatMap((value) => {
      if (!value || typeof value !== 'object') {
        return []
      }

      const media = value as Record<string, unknown>
      const id = stringValue(media.id)
      const name = stringValue(media.name) ?? stringValue(media.title)

      if (!id || !name) {
        return []
      }

      return {
        id,
        type: stringValue(media.type) ?? fallbackType,
        name,
        poster: stringValue(media.poster),
        background: stringValue(media.background),
        releaseInfo: stringValue(media.releaseInfo) ?? stringValue(media.year),
        description: stringValue(media.description),
        raw: media,
      }
    }),
  )
}

export type SubtitleQueryContext = {
  videoId?: string | null
  videoHash?: string | null
  videoSize?: number | null
  filename?: string | null
}


const devicePlayerDefaults = () => devicePlayer('wadi.device.player.v1', () => apiRequest<PlayerPreferences>('/api/settings/player-defaults'))
const subtitleStylePath = (profileId: string) => `/api/profiles/${encodeURIComponent(profileId)}/subtitle-style`

/** Subtitle style follows the profile. Until it saves one, this device's earlier style applies. */
export const subtitleStyleQuery = (profileId = useAppStore.getState().activeProfileId) => queryOptions({
  queryKey: scopedKey(['subtitle-style', profileId]),
  queryFn: async ({ signal }) => {
    const [device, saved] = await Promise.all([
      devicePlayerDefaults(),
      profileId ? apiRequest<{ style: SubtitleStyle | null }>(subtitleStylePath(profileId), { signal, profileId }) : { style: null },
    ])
    rememberSubtitleStyle(profileId, saved.style)
    return { style: saved.style, device: subtitleStyleOf(device) }
  },
})
export async function updateSubtitleStyle(profileId: string, style: SubtitleStyle | null) {
  const saved = await apiRequest<{ style: SubtitleStyle | null }>(subtitleStylePath(profileId), { method: style ? 'PUT' : 'DELETE', body: style ?? undefined, profileId, keepalive: true })
  rememberSubtitleStyle(profileId, saved.style)
  return saved.style
}

/** What the player starts from. The rest (speed, delay, languages) stays on this device. */
export const playerDefaultsQuery = () => {
  const profileId = useAppStore.getState().activeProfileId
  return queryOptions({
    queryKey: queryKeys.playerDefaults,
    queryFn: async ({ client }): Promise<PlayerPreferences> => {
      const device = await devicePlayerDefaults()
      // Playback must not wait on, or lose its style to, a failed settings request.
      const style = profileId ? await client.fetchQuery({ ...subtitleStyleQuery(profileId), retry: false }).then(result => result.style, () => rememberedSubtitleStyle(profileId)) : null
      return { ...device, ...style }
    },
  })
}

export const playerOverrideQuery = (mediaType: string, mediaId: string, enabled = true, profileId = useAppStore.getState().activeProfileId) =>
  queryOptions({
    queryKey: queryKeys.playerOverride(mediaType, mediaId, profileId),
    queryFn: () =>
      deviceOverride(deviceOverrideKey(mediaType, mediaId, profileId), () => apiRequest<PlayerOverride>(
        `/api/settings/player-override/${encodeURIComponent(mediaType)}/${encodeURIComponent(mediaId)}`,
      )),
    enabled,
  })

export const subtitlesQuery = (
  contentType: string,
  mediaId: string,
  {
    enabled = true,
    context,
  }: {
    enabled?: boolean
    context?: SubtitleQueryContext
  } = {},
) => {
  const normalizedContext = normalizeSubtitleQueryContext(context)
  return queryOptions({
    queryKey: queryKeys.subtitles(contentType, mediaId, normalizedContext),
    queryFn: async ({ signal }) => {
      const search = new URLSearchParams(normalizedContext)
      const suffix = search.size ? `?${search.toString()}` : ''
      const data = await apiRequest<ApiResponses<{ subtitles?: SubtitleInfo[] }>>(
        `/api/subtitles/${encodeURIComponent(contentType)}/${encodeURIComponent(mediaId)}${suffix}`, { signal },
      )
      return data.responses.flatMap((item) =>
        (item.response.subtitles ?? []).map((subtitle) => ({
          ...subtitle,
          addon_id: item.addon_id,
        })),
      )
    },
    enabled,
  })
}

function deviceOverrideKey(mediaType: string, mediaId: string, profileId: string | null) {
  return JSON.stringify(['wadi.device.override.v1', profileId, mediaType, mediaId])
}
export function updatePlayerOverride(mediaType: string, mediaId: string, payload: PlayerOverride, profileId = useAppStore.getState().activeProfileId) {
  return saveDeviceOverride(deviceOverrideKey(mediaType, mediaId, profileId), payload)
}

export function updateWatchProgress(payload: WatchProgressRequest) {
  return libraryChanged(apiRequest<WatchState>('/api/watch-progress', {
    method: 'PUT',
    body: payload,
  }), { type: payload.media_type, id: payload.media_id })
}


function normalizeSubtitleQueryContext(context: SubtitleQueryContext | undefined): Record<string, string> {
  if (!context) {
    return {}
  }
  const normalized: Record<string, string> = {}
  const trimmedVideoId = context.videoId?.trim()
  if (trimmedVideoId) {
    normalized.videoId = trimmedVideoId
  }
  const trimmedVideoHash = context.videoHash?.trim()
  if (trimmedVideoHash) {
    normalized.videoHash = trimmedVideoHash
  }
  if (Number.isFinite(context.videoSize) && (context.videoSize ?? 0) >= 0) {
    normalized.videoSize = String(context.videoSize)
  }
  const trimmedFilename = context.filename?.trim()
  if (trimmedFilename) {
    normalized.filename = trimmedFilename
  }
  return normalized
}

export async function reorderAddons(ids: string[]) {
  return apiRequest<ApiListResponse<AddonRecord>>('/api/addons/order', { method: 'PUT', body: { ids }, keepalive: true })
}

export function resetPlayerOverride(mediaType: string, mediaId: string, profileId = useAppStore.getState().activeProfileId) {
  return resetDeviceOverride(deviceOverrideKey(mediaType, mediaId, profileId))
}
