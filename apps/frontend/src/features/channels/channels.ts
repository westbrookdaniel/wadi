import { queryOptions, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect, useSyncExternalStore } from 'react'

import { apiRequest } from '@/api/client'
import { isMissing, localDay, scopedKey } from '@/api/queries'
import type { MediaPreview } from '@/api/types'
import type { PlaybackTarget } from '@/features/media/detail/types'
import type { Sources } from '@/features/media/detail/use-streams'

import { mixName } from '../../../shared/mix.js'

export type Order = 'shuffle' | 'inOrder' | 'upTo'
export type Colour = 'amber' | 'green' | 'blue' | 'coral' | 'violet' | 'pink' | 'teal'
export type ChannelTitle = { type: 'movie' | 'series'; id: string; name: string; poster?: string; background?: string; releaseInfo?: string; description?: string; runtime?: number; seasons?: number[] }
export type Rule = { kind: 'genre' | 'country' | 'person'; value: string } | { kind: 'anime' } | { kind: 'years'; from: number; to: number } | { kind: 'like'; type: ChannelTitle['type']; id: string; name: string }
export type Mix = {
  include: Rule[]; exclude: Rule[]; type: 'both' | 'movie' | 'series'; length: 'any' | 'short' | 'hour' | 'feature' | 'long'; years: { from: number; to: number } | null; rating: number; seen: 'leaveOut' | 'include'
  /** New titles join each week. */ fresh: boolean
  /** Always on. */ pinned: ChannelTitle[]
  /** Keys of titles never to offer again. */ removed: string[]
  /** Keys of titles that had their turn, oldest first. */ past: string[]
}
/** `list` is only its key. It is there for apps from before mixes, which take it for a watchlist. No `titles` means they are still to be found. */
export type MixSource = { list: string; name: string; mix: Mix; titles?: ChannelTitle[]; at?: string }
export type Source = ChannelTitle | { list: string; name: string } | MixSource
/** What Wadi knows about this account's titles, to make rules from. */
export type Words = { genres: string[]; countries: string[]; people: string[]; titles: Array<{ type: ChannelTitle['type']; id: string; name: string; releaseInfo?: string }> }
export type Found = { titles: ChannelTitle[]; /** How many fit, shown or not. */ total: number; pending: number; failed: boolean }
export type Slot = { id: string; sources: Source[]; days: number[]; start: string; count: number; order: Order }
/** Times are seconds since 1970. */
export type Programme = { id: number; video: string | null; start: number; end: number; label?: string; title?: string; art?: string; reason?: string; slot?: string; season?: number | null; /** An episode this profile has watched or begun. */ seen?: true; media: ChannelTitle }
export type Channel = { id: string; kind: 'own' | 'ready'; forYou: boolean; number: number; name: string; colour: Colour; mode: 'going' | 'waits'; order: Order; /** Where a channel that waits was left. */ position: number | null; items: Programme[]; pending: number | null }
export type ChannelConfig = { sources: Source[]; order: Order; mode: 'going' | 'waits'; timeZone: string; slots: Slot[] }
export type ChannelInput = ChannelConfig & { name: string; number: number; colour: Colour; seed?: string }
/** Opens the page of a title, on the episode it was chosen for. */
export type OpenMedia = (media: MediaPreview, video?: string | null) => void
export type Guide = { now: number; ready: boolean; pending: number; channels: Channel[] }
export type Preview = {
  now: number; pending: number; items: Programme[]
  slots: Array<{ id: string; times: Array<{ at: number; start: number; end: number; labels: string[] }> }>
  titles: Array<{ key: string; seasons: number[]; missing: boolean }>
}

export const channelKeys = {
  get guide() { return scopedKey(['channels']) },
  detail: (id: string) => scopedKey(['channel', id]),
}
export const guideQuery = () => queryOptions({ queryKey: channelKeys.guide, queryFn: ({ signal }) => apiRequest<Guide>('/api/channels', { signal }), staleTime: Infinity })
export const channelQuery = (id: string) => queryOptions({ queryKey: channelKeys.detail(id), queryFn: ({ signal }) => apiRequest<Channel & ChannelConfig>(`/api/channels/${id}`, { signal }), staleTime: 0 })
export const previewQuery = (config: ChannelConfig, seed: string, id?: string) => queryOptions({
  queryKey: scopedKey(['channel-preview', id, seed, config]),
  queryFn: ({ signal }) => apiRequest<Preview>('/api/channels/preview', { method: 'POST', body: { ...config, seed, id }, signal }),
  enabled: config.sources.length > 0,
  // Long lists learn their episodes a few at a time.
  refetchInterval: ({ state }) => state.data?.pending && state.dataUpdateCount < 10 && !state.error ? 400 : false,
  staleTime: 60_000,
})

export const wordsQuery = () => queryOptions({ queryKey: scopedKey(['channel-words']), queryFn: ({ signal }) => apiRequest<Words>('/api/channels/words', { signal }), staleTime: 60_000 })
export type MixAsk = { mix: Mix; keep: ChannelTitle[] }
/** Titles for a mix, after the ones to keep. Asked again while there are more pages to read. */
export const mixQuery = (ask: MixAsk | null) => queryOptions({
  queryKey: scopedKey(['channel-mix', ask]),
  queryFn: ({ signal }) => apiRequest<Found>('/api/channels/mix', { method: 'POST', body: { ...ask, day: localDay() }, signal }),
  enabled: Boolean(ask),
  // Enough for the most a mix may read, from addons that take their time.
  refetchInterval: ({ state }) => state.data?.pending && state.dataUpdateCount < 20 && !state.error ? 300 : false,
  staleTime: Infinity, gcTime: 60_000, retry: false,
})

export const saveChannel = (input: ChannelInput, id?: string) => apiRequest<Channel>(id ? `/api/channels/${id}` : '/api/channels', { method: id ? 'PUT' : 'POST', body: input })
export const deleteChannel = (id: string) => apiRequest<null>(`/api/channels/${id}`, { method: 'DELETE' })
export const keepChannel = (id: string) => apiRequest<Channel>(`/api/channels/${id}/keep`, { method: 'POST', body: { timeZone: localTimeZone() } })
export const somethingElse = (id: string) => apiRequest<Channel>(`/api/channels/${id}/something-else`, { method: 'POST', body: { day: localDay() } })
/** Going on to the next programme waits for these, so an answer that never comes must not hold it up. */
export const reportPlaying = (id: string, body: { item: number; position: number; duration?: number; ended?: boolean }) => apiRequest<Channel>(`/api/channels/${id}/playing`, { method: 'PUT', body, signal: AbortSignal.timeout(10_000) })

/** Put one channel's fresh lineup into the guide. */
export function updateGuide(client: QueryClient, channel: Channel) {
  client.setQueryData<Guide>(channelKeys.guide, guide => guide && { ...guide, channels: [...guide.channels.filter(item => item.id !== channel.id), channel].sort((a, b) => a.number - b.number) })
}

/** Tells the server a programme on a channel that waits is over, and gives the channel as it is after that. */
export async function moveOn(client: QueryClient, channel: Channel, item: Programme) {
  const moved = await reportPlaying(channel.id, { item: item.id, position: 0, ended: true }).catch(() => undefined)
  if (moved) updateGuide(client, moved)
  return moved
}

const refreshKey = () => scopedKey(['channels-refresh', localDay()])
// Only the latest refresh may change the guide: an earlier one can answer with a channel as it was.
let turn = 0
/** For a channel that was kept or deleted: drop a refresh that began before, and ask for one that knows. */
export async function refreshGuide(client: QueryClient) {
  turn++
  await client.cancelQueries({ queryKey: refreshKey() })
  await client.invalidateQueries({ queryKey: refreshKey() })
}
/** The saved guide at once, then brought up to date in small steps while it is open. */
export function useGuide() {
  const client = useQueryClient()
  const guide = useQuery(guideQuery())
  const refresh = useQuery({
    queryKey: refreshKey(),
    queryFn: async ({ queryKey }) => {
      const mine = ++turn
      const fresh = await apiRequest<Guide>('/api/channels/refresh', { method: 'POST', body: { day: localDay() } })
      if (mine === turn) client.setQueryData(channelKeys.guide, fresh)
      const steps = client.getQueryData<{ steps: number }>(queryKey)?.steps ?? 0
      return { pending: fresh.pending, at: Date.now(), steps: fresh.pending ? steps + 1 : 0 }
    },
    enabled: guide.isFetched,
    refetchInterval: ({ state }) => state.data?.pending && state.data.steps < 12 && !state.error ? 500 : 20 * 60_000,
    staleTime: 30_000,
    retry: false,
  })
  return {
    guide: guide.data,
    /** There is no guide to show. */
    failed: isMissing(guide) || Boolean(guide.data && !guide.data.channels.length && refresh.isError),
    /** The guide shown is the saved one, and could not be brought up to date. */
    isOld: refresh.isError,
    isLoading: guide.isLoading || Boolean(guide.data && !guide.data.channels.length && refresh.isPending && refresh.fetchStatus !== 'idle'),
    isFilling: Boolean(refresh.data?.pending) && !refresh.isError,
    refresh: () => { if (!guide.data) void guide.refetch(); void client.invalidateQueries({ queryKey: refreshKey() }) },
  }
}

// One clock for everything on screen.
let second = Math.floor(Date.now() / 1000)
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined
function subscribe(listener: () => void) {
  listeners.add(listener)
  timer ??= setInterval(() => { second = Math.floor(Date.now() / 1000); listeners.forEach(notify => notify()) }, 1000)
  return () => { listeners.delete(listener); if (!listeners.size) { clearInterval(timer); timer = undefined } }
}
/** The time in seconds, rounded down so a page only renders as often as it needs to. */
export function useNow(step = 10) {
  useEffect(() => { second = Math.floor(Date.now() / 1000) }, [])
  return useSyncExternalStore(subscribe, () => Math.floor(second / step) * step, () => 0)
}
/** A channel that waits starts when the viewer does, so its times are worked out from now. */
export function lineup(channel: Channel, now: number): Programme[] {
  if (channel.position === null || !channel.items.length) return channel.items
  const shift = now - channel.position - channel.items[0].start
  return channel.items.map(item => ({ ...item, start: item.start + shift, end: item.end + shift }))
}
export const onNow = (channel: Channel, now: number) => lineup(channel, now).find(item => item.start <= now && item.end > now)
/** Where to join a programme: its beginning, where a channel that waits was left, or where a live one has got to. */
export const joinAt = (channel: Channel, item: Programme, live: boolean) => !live ? 0 : channel.mode === 'waits' ? channel.position ?? 0 : Math.max(0, Date.now() / 1000 - item.start)

export const localTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
export function clockTime(at: number, { period = false, timeZone }: { period?: boolean; timeZone?: string } = {}) {
  const parts = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone }).formatToParts(at * 1000)
  return parts.filter(part => part.type !== 'dayPeriod').map(part => part.value).join('').trim() + (period && parts.some(part => part.type === 'dayPeriod') ? ` ${parts.find(part => part.type === 'dayPeriod')?.value.toLowerCase()}` : '')
}
export const programmeLine = (item: Programme) => [item.label, item.title].filter(Boolean).join(', ')
export const toMedia = ({ type, id, name, poster, background, releaseInfo, description }: ChannelTitle): MediaPreview => ({ id, type, name, poster, background, releaseInfo, description, raw: { id, type, name, poster, background } })
export function toTarget(item: Programme): PlaybackTarget {
  const [, season, episode] = /^S(\d+) E(\d+)$/.exec(item.label ?? '') ?? []
  return { mediaType: item.media.type, mediaId: item.media.id, videoId: item.video, channel: true, episodeContext: item.video ? { season: season ? Number(season) : null, episode: episode ? Number(episode) : null, title: item.title ?? '' } : null }
}
export const isMix = (source: Source): source is MixSource => 'mix' in source
export const newMix = (more: Partial<Mix> = {}): Mix => ({ include: [], exclude: [], type: 'both', length: 'any', years: null, rating: 0, seen: 'leaveOut', fresh: true, pinned: [], removed: [], past: [], ...more })
export const newMixSource = (mix: Partial<Mix> = {}, titles?: ChannelTitle[]): MixSource => { const rules = newMix(mix); return { list: `mix:${crypto.randomUUID()}`, name: mixName(rules), mix: rules, titles } }
export const mixNote = ({ titles, mix }: MixSource) => !titles ? 'Finding titles…' : `${titles.length} title${titles.length === 1 ? '' : 's'}${mix.fresh ? ', new ones each week' : ''}`
export const titleKey = ({ type, id }: Pick<ChannelTitle, 'type' | 'id'>) => `${type}:${id}`
export const offline = 'You’re offline. Connect, then try again.'
/** Why Wadi has nothing to play by itself. */
export function noSource(streams: Sources, item?: Programme) {
  if (!navigator.onLine) return offline
  if (streams.data.length) return 'There is nothing here for Wadi to pick. Choose a source yourself.'
  if (streams.error || streams.addons.length && streams.addons.every(addon => addon.state === 'failed')) return 'None of your addons answered.'
  return `None of your addons has a source for ${item?.video && item.label || item?.media.name}.`
}
export const sourceKey = (source: Source) => 'list' in source ? `list:${source.list}` : `${source.type}:${source.id}`

export const numberColour: Record<Colour, string> = {
  amber: 'text-amber-800 dark:text-[#eabf48]', green: 'text-emerald-800 dark:text-[#6cb585]', blue: 'text-blue-700 dark:text-[#7aa5f7]', coral: 'text-red-700 dark:text-[#ec8875]',
  violet: 'text-violet-700 dark:text-[#a294ec]', pink: 'text-pink-700 dark:text-[#df7fb3]', teal: 'text-teal-800 dark:text-[#4fb3b3]',
}
export const tileColour: Record<Colour, string> = { amber: 'bg-[#eabf48]', green: 'bg-[#5fa777]', blue: 'bg-[#6f9bf2]', coral: 'bg-[#e4715c]', violet: 'bg-[#a294ec]', pink: 'bg-[#df7fb3]', teal: 'bg-[#4fb3b3]' }
