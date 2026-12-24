import { hashKey, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { z } from 'zod'

import { topSources } from '../../shared/top-of-home.js'
import { desktopBridge } from '@/lib/desktop'
import { LAST_VISIT_KEY, storedToken, useAppStore } from '@/store/app-store'
import { isKnownTitle, onKnownTitles } from './known-titles'
import { queryKeys, scopedKey } from './queries'
import type { BrowseLayout, Picks } from './types'

// The last home page this device showed, so a returning viewer starts from it instead of a loader.
// It belongs to one session and one profile, and every restored query is refetched at once.
// Bump VERSION whenever a stored shape changes: older copies are then ignored.
const VERSION = 1
const MAX_AGE = 7 * 24 * 60 * 60 * 1000
const MAX_CHARS = 500_000
const ROW_ITEMS = 12

const text = z.string()
const card = z.object({ id: text, type: text, name: text, poster: text.optional(), background: text.optional(), releaseInfo: text.optional(), description: text.optional() })
// The opening screen of a stream shows the logo, or the name when there is none. Without it here the name would show first and then be replaced.
const details = card.extend({ logo: text.optional().catch(undefined) })
const episode = z.object({ id: text, title: text, season: z.number().nullable(), episode: z.number().nullable(), videoIds: z.array(text) }).loose()

const pick = z.object({
  wildcard: z.boolean(), reason: z.object({ kind: text, text }).nullable(),
  facts: card.extend({ runtime: z.number().optional(), rating: z.number().optional(), genres: z.array(text), directors: z.array(text), cast: z.array(text) }),
})

// Only what the home page draws is kept. Account details, addon URLs and stream links never are.
const parts: Record<string, { shape: z.ZodType; keep?: (data: never) => unknown; restore?: (data: never) => unknown }> = {
  profiles: { shape: z.array(z.object({ id: text, name: text, avatar_key: text, theme_color: text.nullable() }).loose()).min(1) },
  catalogs: { shape: z.array(z.object({ addon_id: text, addon_name: text, catalog: z.object({ id: text, type: text }).loose() })) },
  lists: { shape: z.array(z.object({ id: text, name: text, is_default: z.boolean() }).loose()) },
  'browse-layout': { shape: z.object({ pages: z.object({ home: z.object({ order: z.array(text), hidden: z.array(text) }).loose() }) }).loose() },
  'continue-watching': { shape: z.array(z.object({ media_type: text, media_id: text, video_id: text.nullable(), position_seconds: z.number() }).loose()) },
  'list-items': {
    shape: z.array(z.object({ id: text, media_type: text, media_id: text, title: text, poster: text.nullable(), meta: z.object({ background: text }).nullable() }).loose()),
    // The top of Home may show a list too.
    keep: (items: { meta: { background?: unknown } | null }[]) => items.map(item => ({ ...item, meta: typeof item.meta?.background === 'string' ? { background: item.meta.background } : null })),
    restore: (items: { media_id: string; media_type: string; title: string; meta: { background: string } | null }[]) => items.map(item => ({ ...item, meta: item.meta && { id: item.media_id, type: item.media_type, name: item.title, ...item.meta } })),
  },
  catalog: {
    shape: z.array(card),
    keep: (items: z.infer<typeof card>[]) => items.slice(0, ROW_ITEMS).map(item => card.parse({ ...item, description: item.description?.slice(0, 300) })),
    restore: (items: z.infer<typeof card>[]) => items.map(item => ({ ...item, raw: { id: item.id, type: item.type, name: item.name, background: item.background } })),
  },
  meta: {
    shape: z.object({ responses: z.array(z.object({ addon_id: text, response: z.object({ meta: details }) })) }),
    keep: (data: { responses: { addon_id: string; response: { meta?: unknown } }[] }) => ({ responses: data.responses.flatMap(({ addon_id, response }) => {
      const meta = details.safeParse(response.meta)
      return meta.success ? [{ addon_id, response: { meta: meta.data } }] : []
    }).slice(0, 1) }),
    // The detail page checks this: the episodes and the rest of the metadata are still to come.
    restore: (data: object) => ({ ...data, partial: true }),
  },
  picks: {
    shape: z.object({ day: text, stale: z.boolean(), items: z.array(pick) }),
    keep: (data: Picks) => ({ ...data, items: data.items.filter(item => !isKnownTitle(item.facts)).slice(0, ROW_ITEMS).map(item => pick.parse({ ...item, facts: { ...item.facts, cast: [], description: item.facts.description?.slice(0, 300) } })) }),
  },
  'episode-library': { shape: z.object({ items: z.array(z.object({ media_id: text, title: text, poster: text.nullable(), fresh: z.boolean(), episodes: z.array(episode) })), truncated: z.boolean() }) },
  'new-episodes': { shape: z.object({ opened_at: text.nullable(), cleared: z.array(z.tuple([text, text])) }) },
}
const order = ['profiles', 'browse-layout', 'catalogs', 'lists', 'continue-watching', 'picks', 'list-items', 'new-episodes', 'episode-library', 'meta', 'catalog']
const required = ['profiles', 'browse-layout', 'catalogs', 'lists', 'continue-watching']
const partName = (head: readonly unknown[]) => String(head[0] === 'lists' && head.length > 1 ? head[1] : head[0])

const visitSchema = z.object({
  version: z.literal(VERSION), session: text, userId: text, profileId: text, savedAt: z.number(),
  entries: z.array(z.tuple([z.array(z.unknown()).min(1), z.number(), z.unknown()])),
})

// Not a secret: it only tells whether the copy was made by the session that is reading it.
function sessionMark(token: string) {
  let hash = 0xcbf29ce484222325n
  for (const char of token) hash = BigInt.asUintN(64, (hash ^ BigInt(char.codePointAt(0) ?? 0)) * 0x100000001b3n)
  return hash.toString(36)
}

export function clearLastVisit() {
  try { localStorage.removeItem(LAST_VISIT_KEY) } catch { /* Nothing is kept when storage is blocked. */ }
}

/** Fills a new client from the last visit. Returns the account it came from, or null when there is nothing usable. */
export function restoreLastVisit(client: QueryClient, now = Date.now()): string | null {
  const { token, activeProfileId } = useAppStore.getState()
  if (!token || !activeProfileId) return null
  try {
    const stored = localStorage.getItem(LAST_VISIT_KEY)
    if (!stored) return null
    const visit = visitSchema.safeParse(JSON.parse(stored))
    if (!visit.success || visit.data.session !== sessionMark(token) || visit.data.savedAt > now || now - visit.data.savedAt > MAX_AGE) { clearLastVisit(); return null }
    // A second tab may be using another profile. Its copy stays, but is never shown here.
    if (visit.data.profileId !== activeProfileId) return null
    const restored: [QueryKey, number, unknown][] = []
    for (const [head, at, data] of visit.data.entries) {
      const part = parts[partName(head)]
      if (!part || at > now || now - at > MAX_AGE) continue
      const value = part.shape.safeParse(data)
      if (!value.success) { clearLastVisit(); return null }
      restored.push([scopedKey(head), at, part.restore ? part.restore(value.data as never) : value.data])
    }
    if (!restored.some(([key]) => key[0] === 'profiles')) return null
    for (const [key, updatedAt, data] of restored) client.setQueryData(key, data, { updatedAt })
    // Restored answers are shown but never trusted: every one is refetched as soon as it is used.
    void client.invalidateQueries({ refetchType: 'none' })
    return visit.data.userId
  } catch { clearLastVisit(); return null }
}

const showsPicks = ({ hero }: BrowseLayout) => topSources(hero).some(source => source.on && source.key === 'auto')

/** Takes picks out of the copy at once. The page may close, or have forgotten the rest of Home, before it is next saved. */
function dropPicks(profileId: string, keep: (item: Picks['items'][number]) => boolean) {
  try {
    const visit = visitSchema.parse(JSON.parse(localStorage.getItem(LAST_VISIT_KEY) ?? ''))
    const entry = visit.entries.find(([head]) => head[0] === 'picks')
    if (!entry || visit.profileId !== profileId || useAppStore.getState().activeProfileId !== profileId) return
    const picks = entry[2] as Picks, items = picks.items.filter(keep)
    if (items.length === picks.items.length) return
    entry[2] = { ...picks, items }
    localStorage.setItem(LAST_VISIT_KEY, JSON.stringify(visit))
  } catch { /* No copy, or one that is refused when it is read. */ }
}

function saveLastVisit(client: QueryClient, userId: string, profileId: string) {
  const { token, activeProfileId } = useAppStore.getState()
  // Another tab may have signed out or changed account since this one loaded.
  if (!token || activeProfileId !== profileId || !desktopBridge() && storedToken() !== token) return
  const scope = hashKey([scopedKey([])[0]])
  const found = client.getQueryCache().getAll().flatMap(query => {
    const head = query.queryKey.slice(0, -1), name = partName(head), part = parts[name]
    if (!part || query.state.data === undefined || hashKey([query.queryKey.at(-1)]) !== scope) return []
    // Search results share the catalog key, and the detail page the metadata key. Home rows need neither.
    if (name === 'catalog' && Object.keys(head[3] as object).join() !== 'addon_id') return []
    return [{ head, name, at: query.state.dataUpdatedAt, data: query.state.data, part }]
  })
  if (!required.every(name => found.some(entry => entry.name === name))) return
  const watching = found.find(entry => entry.name === 'continue-watching')?.data as { media_type: string; media_id: string }[]
  const layout = found.find(entry => entry.name === 'browse-layout')?.data as BrowseLayout
  const entries: unknown[] = []
  let size = 0
  for (const { head, name, at, data, part } of found.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name))) {
    if (name === 'picks' && !showsPicks(layout)) continue
    if (name === 'meta' && !watching.some(item => item.media_type === head[1] && item.media_id === head[2])) continue
    const entry = [head, at, part.keep ? part.keep(data as never) : data]
    const length = JSON.stringify(entry).length
    if (size + length > MAX_CHARS) continue
    size += length
    entries.push(entry)
  }
  try {
    localStorage.setItem(LAST_VISIT_KEY, JSON.stringify({ version: VERSION, session: sessionMark(token), userId, profileId, savedAt: Date.now(), entries }))
  } catch { clearLastVisit() }
}

/** Keeps the copy up to date once the server has confirmed the session. */
export function keepLastVisit(client: QueryClient, restoredFrom: string | null) {
  const profileId = useAppStore.getState().activeProfileId
  if (!profileId) return () => {}
  let timer: ReturnType<typeof setTimeout> | undefined
  const confirmedUser = () => client.getQueryData<{ id: string }>(queryKeys.me)?.id
  const save = () => {
    clearTimeout(timer); timer = undefined
    const userId = confirmedUser()
    if (userId) saveLastVisit(client, userId, profileId)
  }
  const onHide = () => { if (timer && document.visibilityState === 'hidden') save() }
  const unsubscribe = client.getQueryCache().subscribe(event => {
    if (event.type !== 'updated' || event.action.type !== 'success') return
    const userId = confirmedUser()
    if (!userId) return
    if (restoredFrom && restoredFrom !== userId) {
      // A different account signed in on this device outside this window.
      clearLastVisit(); useAppStore.getState().setActiveProfileId(null)
      return
    }
    if (client.getQueryData<{ id: string }[]>(queryKeys.profiles)?.some(profile => profile.id === profileId) === false) {
      // The profile was deleted on another device.
      clearTimeout(timer); timer = undefined; clearLastVisit()
      return
    }
    if (event.query.queryKey[0] === 'browse-layout' && !showsPicks(event.query.state.data as BrowseLayout)) dropPicks(profileId, () => false)
    timer ??= setTimeout(save, 2000)
  })
  const stopWatching = onKnownTitles(() => dropPicks(profileId, item => !isKnownTitle(item.facts)))
  document.addEventListener('visibilitychange', onHide)
  return () => { clearTimeout(timer); unsubscribe(); stopWatching(); document.removeEventListener('visibilitychange', onHide) }
}
