import { useQueries, type UseQueryOptions } from '@tanstack/react-query'
import { useState } from 'react'
import { topSources, type TopSource } from '../../../shared/top-of-home.js'
import { catalogQuery, listItemsQuery } from '@/api/queries'
import type { BrowseLayout, CatalogEntry, ListItem, MediaPreview, UserList } from '@/api/types'
import { stringValue } from '@/lib/utils'
import { usePicks } from '../for-you/use-picks'
import type { BrowseRowCandidate } from './browse-layout'
import { interleaveMedia } from './discover'

export const TOP_TITLES = 6
/** `label` stands above the title: why it was picked, or where it comes from. */
export type TopFilm = MediaPreview & { label: string | null; pick: boolean }
type Source = { key: string; title: string; label: string; from?: string; row?: string; entry?: CatalogEntry; list?: UserList; missing?: boolean }

export function describeSource(key: string, candidates: BrowseRowCandidate[]): Source {
  if (key === 'auto') return { key, title: 'Made for you', label: '' }
  const row = candidates.find(row => key === 'first' ? row.kind === 'catalog' : row.kind !== 'continue' && row.key === key)
  if (!row) return { key, title: key === 'first' ? 'First catalog' : 'No longer available', label: '', missing: true }
  return { key, title: key === 'first' ? 'First catalog' : row.title, label: row.title, from: key === 'first' ? row.title : row.subtitle, row: row.key, entry: row.catalogEntry, list: row.list }
}

export function writeTop(layout: BrowseLayout, change: { sources?: TopSource[]; rotate?: boolean; keepRows?: boolean }): BrowseLayout {
  const hero = { source: 'auto', rotate: true, ...layout.hero }, sources = change.sources ?? topSources(layout.hero), on = sources.find(source => source.on)
  return { ...layout, hero: { ...hero, ...change, sources, hidden: !on, source: on?.key ?? hero.source } }
}

const sourcesOn = (layout: BrowseLayout) => topSources(layout.hero).filter(source => source.on)

/** A few words for a row that leads to the page. */
export function topSummary(layout: BrowseLayout, candidates: BrowseRowCandidate[]) {
  const on = sourcesOn(layout)
  return on.length > 1 ? `${on.length} sources` : on.length ? describeSource(on[0].key, candidates).title : 'Nothing on top'
}

/** The rows below, without what is at the top when it was asked not to be in both places. The top shows only the films of a row of films and series, so its series stay. */
export function withoutTopRows(rows: BrowseRowCandidate[], layout: BrowseLayout, candidates: BrowseRowCandidate[]) {
  if (layout.hero?.keepRows !== false) return rows
  const top = new Map(sourcesOn(layout).map(({ key }) => describeSource(key, candidates)).map(({ row, entry }) => [row, entry]))
  return rows.flatMap(row => {
    if (!top.has(row.key)) return [row]
    const rest = row.catalogEntries?.filter(entry => entry !== top.get(row.key))
    return rest?.length ? [{ ...row, catalogEntries: rest }] : []
  })
}

const fromList = (items: ListItem[]): MediaPreview[] => items.map(item => ({ id: item.media_id, type: item.media_type, name: item.title, poster: item.poster ?? undefined, background: stringValue(item.meta?.background), releaseInfo: item.release_info ?? undefined, raw: item.meta ?? {} }))
/** What a source that failed has to show. */
const nothing: MediaPreview[] = []
const contentsQuery = ({ entry, list }: Source) => (entry ? catalogQuery(entry.catalog.type, entry.catalog.id, { addon_id: entry.addon_id }) : { ...listItemsQuery(list!.id), select: fromList }) as UseQueryOptions<MediaPreview[]>

/**
 * The titles at the top of Home: one from each source in turn. A source that hasn't answered keeps its places,
 * as null, so whoever answers first is shown where it belongs. What a source first showed stays while the page
 * is open; newer titles are used the next time, as with picks. One that failed may still come when nothing else did.
 * `candidates` is null until the catalogs and lists are known.
 */
export function useTopOfHome(layout: BrowseLayout | null, candidates: BrowseRowCandidate[] | null) {
  const on = layout ? sourcesOn(layout).map(({ key }) => describeSource(key, candidates ?? [])) : []
  const picks = usePicks(on.some(source => source.key === 'auto'))
  const [held, setHeld] = useState<Record<string, MediaPreview[]>>({})
  const filmsOf = (source: Source): TopFilm[] | undefined => {
    if (source.key === 'auto') return picks.isLoading ? undefined : picks.picks.filter(film => film.background || film.poster).map(film => ({ ...film, label: film.reason, pick: true }))
    if (!candidates) return undefined
    return source.missing ? [] : held[source.key]?.map(film => ({ ...film, label: source.label, pick: false }))
  }
  // Six sources fill six places. Another is asked only when one of those has nothing.
  let room = TOP_TITLES
  const needed = on.filter(source => {
    if (!room) return false
    if (filmsOf(source)?.length !== 0) room--
    return true
  })
  const mixed = interleaveMedia(needed.map(source => filmsOf(source) ?? Array<null>(TOP_TITLES).fill(null)))
  // Nothing to show, and not because someone's list is empty: a new profile has no picks yet, or a catalog is gone.
  const first = !mixed.length && on.some(source => !source.list) && candidates ? describeSource('first', candidates) : null
  const asked = [...needed, ...(first && !needed.some(source => source.key === 'first') ? [first] : [])].filter(source => source.entry || source.list)
  const answers = useQueries({ queries: asked.map(contentsQuery) })
  const films = first ? first.missing ? [] : filmsOf(first) ?? [null] : mixed
  const fresh = asked.flatMap((source, index) => {
    const { data, isError } = answers[index]
    const known = held[source.key], wanted = known === nothing ? data && !films.some(Boolean) : !known && (data || isError)
    return wanted ? [[source.key, data?.filter(film => film.background || film.poster) ?? nothing] as const] : []
  })
  if (fresh.length) setHeld({ ...held, ...Object.fromEntries(fresh) })
  return {
    films, loading: films.some(film => !film) || !films.length && answers.some(answer => answer.isLoading),
    failed: Boolean(first) && answers.some(answer => answer.isError),
    retry: () => answers.forEach(answer => { if (answer.isError) void answer.refetch() }),
    // Without any catalog there is nothing to wait for or say.
    shown: films.length > 0 || Boolean(first && !first.missing),
  }
}
