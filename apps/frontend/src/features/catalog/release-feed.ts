import { createContext } from 'react'
import type { z } from 'zod'
import type { NewEpisodesPreferences } from '@/api/types'
import type { episodeCatalogSchema } from '../media/detail/episode-catalog'

const DAY = 86400000
export const defaultReleasePreferences: NewEpisodesPreferences = { showBadges: true, showCalendar: true, days: 14, includeSpecials: false, listId: '' }
type TrackedShow = { media_id: string; title: string; poster: string | null }
export type Release = { show: TrackedShow; episode: z.infer<typeof episodeCatalogSchema>['items'][number] }
/** One line in the list: everything new from one show, in the order to watch it. */
export type NewShow = { show: TrackedShow; episodes: Release['episode'][] }

/** `releases` are out, not watched and not cleared, newest first. `openedAt` is undefined until it is known. */
type Releases = { releases: Release[]; counts: Record<string, number>; on: boolean; waiting: boolean; failed: boolean; openedAt?: string | null; reload: () => void }
export const ReleaseContext = createContext<Releases>({ releases: [], counts: {}, on: false, waiting: false, failed: false, reload: () => {} })

/** A date without a time counts as out once that day has ended in UTC, as on the server. */
export const outAt = ({ released, releasePrecision }: Release['episode']) => released ? Date.parse(released) + (releasePrecision === 'date' ? DAY : 0) : NaN

/** The start of the day an episode is listed under, for the viewer. A date without a time stays that date. */
export function releaseDay({ released = '', releasePrecision }: Release['episode']) {
  const day = releasePrecision === 'date' ? new Date(`${released}T00:00`) : new Date(released)
  return day.setHours(0, 0, 0, 0)
}

/** What came out in the chosen time, newest first. Nothing about what is still to come. */
export function selectReleases(releases: Release[], { days, includeSpecials }: NewEpisodesPreferences, now: number) {
  return releases
    .filter(({ episode }) => !episode.releaseConflicting && outAt(episode) <= now && Date.parse(episode.released!) >= now - days * DAY && (includeSpecials || episode.season !== 0))
    .sort((a, b) => releaseDay(b.episode) - releaseDay(a.episode) || outAt(b.episode) - outAt(a.episode) || a.show.title.localeCompare(b.show.title) || inOrder(a.episode, b.episode))
}
const inOrder = (a: Release['episode'], b: Release['episode']) => (a.season ?? Infinity) - (b.season ?? Infinity) || (a.episode ?? Infinity) - (b.episode ?? Infinity) || 0

/** Shows keep the place of their newest episode. */
export function groupByShow(releases: Release[]): NewShow[] {
  const shows = new Map<string, NewShow>()
  for (const { show, episode } of releases) {
    const known = shows.get(show.media_id)
    if (known) known.episodes.push(episode)
    else shows.set(show.media_id, { show, episodes: [episode] })
  }
  for (const { episodes } of shows.values()) episodes.sort((a, b) => outAt(a) - outAt(b) || inOrder(a, b))
  return [...shows.values()]
}

export function dayLabel(day: number, now = new Date()) {
  const today = new Date(now).setHours(0, 0, 0, 0), ago = Math.round((today - day) / DAY), date = new Date(day)
  if (ago < 1) return 'Today'
  if (ago === 1) return 'Yesterday'
  return date.toLocaleDateString(undefined, ago < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'short', ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
}

/** "S1 E9, The Lamp Room", with only the parts that are known. */
export function episodeLine({ season, episode, title }: Release['episode']) {
  const number = season !== null && episode !== null ? `S${season} E${episode}` : ''
  return [number, title === number ? '' : title].filter(Boolean).join(', ')
}

// Bound provider traffic, and cancel queued work when its profile leaves the screen.
let active = 0
const queue: (() => void)[] = []
export async function withReleaseSlot<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  await new Promise<void>((resolve, reject) => {
    const start = () => { signal.removeEventListener('abort', abort); active++; resolve() }
    const abort = () => { const index = queue.indexOf(start); if (index >= 0) queue.splice(index, 1); reject(new DOMException('Aborted', 'AbortError')) }
    if (signal.aborted) return abort()
    if (active < 4) start()
    else { queue.push(start); signal.addEventListener('abort', abort, { once: true }) }
  })
  try { signal.throwIfAborted(); return await run() }
  finally { active--; queue.shift()?.() }
}
