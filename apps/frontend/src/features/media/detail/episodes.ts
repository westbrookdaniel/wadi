import type { WatchState } from '@/api/types'
import { stringValue } from '@/lib/utils'

import type { Episode } from './types'

export function parseEpisodes(raw: Record<string, unknown>): Episode[] {
  return (Array.isArray(raw.videos) ? raw.videos : []).flatMap((value: unknown) => {
    if (!value || typeof value !== 'object') return []
    const video = value as Record<string, unknown>, id = stringValue(video.id)
    if (!id) return []
    const season = numberValue(video.season), episode = numberValue(video.episode)
    return {
      id, season, episode,
      title: stringValue(video.title) ?? stringValue(video.name) ?? (episode === null ? id : `Episode ${episode}`),
      released: stringValue(video.released),
      overview: stringValue(video.overview) ?? stringValue(video.description),
      thumbnail: stringValue(video.thumbnail) ?? stringValue(video.poster),
    }
  })
}
function numberValue(value: unknown) {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number) ? number : null
}

export const matchesEpisode = (episode: Episode, id: string | null | undefined) => Boolean(id && (episode.id === id || episode.videoIds?.includes(id)))

/** "4. The Depot", or "Episode 4" when its name says no more than that. */
export function episodeName({ episode, title }: Episode) {
  if (episode === null) return title
  return /^(?:s\d+ ?)?e(?:p(?:isode)?)?[ .]?\d+$/i.test(title.trim()) ? `Episode ${episode}` : `${episode}. ${title}`
}

const byNumber = (a: Episode, b: Episode) => (a.episode ?? Infinity) - (b.episode ?? Infinity) || 0
export const inSeason = (episodes: Episode[], season: number | null) => episodes.filter(episode => episode.season === season).sort(byNumber)

const newest = (states: WatchState[]) => states.reduce<WatchState | undefined>((last, state) => last && (last.updated_at ?? '') >= (state.updated_at ?? '') ? last : state, undefined)
/** What this viewer did with each episode. One that several addons list can be saved under any of its ids, and the last word counts. */
export function watchStates(episodes: Episode[], items: WatchState[] = []) {
  const saved = new Map(items.map(item => [item.video_id, item]))
  return new Map(episodes.flatMap(episode => {
    const state = newest((episode.videoIds ?? [episode.id]).flatMap(id => saved.get(id) ?? []))
    return state ? [[episode.id, state] as const] : []
  }))
}

const started = (state?: WatchState) => Boolean(state && !state.watched && state.position_seconds > 0)
/** Specials come after every season, whatever their number says. */
const seasonOrder = (season: number | null) => season === 0 ? Infinity : season ?? Number.MAX_VALUE

/**
 * Where this viewer is in a show, going by the last episode they had anything to do with: that one while it is
 * unfinished, or else the first after it that they have not seen. When they have seen all of those they are watching
 * again, and it is simply the next. Nothing for a show not begun yet, or seen to the end.
 */
export function upToEpisode(episodes: Episode[], states: Map<string, WatchState>): Episode | undefined {
  const order = [...episodes].sort((a, b) => a.season === b.season ? byNumber(a, b) : seasonOrder(a.season) - seasonOrder(b.season))
  const latest = (list: Episode[]) => list.reduce<{ index: number; at: string } | undefined>((best, episode, index) => {
    const state = states.get(episode.id), at = state?.updated_at ?? ''
    return (state?.watched || started(state)) && (!best || at >= best.at) ? { index, at } : best
  }, undefined)
  const after = (list: Episode[]) => {
    const last = latest(list)
    if (!last) return undefined
    if (started(states.get(list[last.index].id))) return list[last.index]
    const later = list.slice(last.index + 1)
    return later.find(episode => !states.get(episode.id)?.watched) ?? later[0]
  }
  const last = latest(order), seasons = order.filter(episode => episode.season)
  if (!last || order[last.index].season) return after(seasons)
  // Specials and extras are not part of the story: after the last of them it goes on where the seasons were left.
  return after(order.filter(episode => episode.season === order[last.index].season)) ?? after(seasons)
}

/** "1 h 52 min" */
export function formatMinutes(minutes: number) {
  const whole = Math.max(1, Math.round(minutes)), hours = Math.floor(whole / 60), rest = whole % 60
  return [hours && `${hours} h`, rest && `${rest} min`].filter(Boolean).join(' ')
}

/**
 * How long an episode really is once it has played here, else what is usual for the show. In minutes. A length far from
 * the usual one was a trailer, a sample, a page saying the source is gone, or a whole season in one file.
 */
export function episodeLength(state: WatchState | undefined, usual: number | undefined) {
  const known = (state?.duration_seconds ?? 0) / 60
  return known >= (usual ? usual / 3 : 5) && known <= Math.max(240, (usual ?? 0) * 3) ? known : usual
}

const DAY = 86400000
const localDay = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
/** When an episode that isn't out yet will be: "Friday" within a week, else "12 Mar". Nothing for one that is out, or that nobody knows a date for. */
export function comesOut({ released, releaseConflicting }: Episode, now = new Date()) {
  const at = releaseConflicting || !released || !/^\d{4}-\d{2}-\d{2}/.test(released) ? NaN : Date.parse(released)
  if (!Number.isFinite(at)) return undefined
  // Only a day, which is the same day everywhere.
  const dayOnly = /^\d{4}-\d{2}-\d{2}(?:$|T00:00:00(?:\.0+)?Z$)/.test(released!), day = dayOnly ? at : localDay(new Date(at)), away = Math.round((day - localDay(now)) / DAY)
  if (away < 0 || (released!.length > 10 && at <= now.getTime())) return undefined
  if (away < 2) return away ? 'Tomorrow' : 'Today'
  return new Date(day).toLocaleDateString(undefined, { timeZone: 'UTC', ...away < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'short', ...away > 330 && { year: 'numeric' } } })
}

export type EpisodeStatus = { line?: string; /** How much of it was seen, out of 1. */ progress?: number; watched: boolean; soon: boolean }
/** The one line under an episode's name, and how its row looks. */
export function episodeStatus(episode: Episode, state: WatchState | undefined, usual: number | undefined, now?: Date): EpisodeStatus {
  const watched = Boolean(state?.watched), length = episodeLength(state, usual), date = watched || started(state) ? undefined : comesOut(episode, now)
  if (date) return { line: date, watched, soon: true }
  const whole = length && formatMinutes(length)
  if (!started(state) || !state) return { line: whole || undefined, watched, soon: false }
  const left = length && length - state.position_seconds / 60
  return { line: left && left > 0 ? `${formatMinutes(Math.ceil(left - 0.01))} left` : whole || undefined, progress: length ? Math.min(1, state.position_seconds / 60 / length) : 0, watched, soon: false }
}
