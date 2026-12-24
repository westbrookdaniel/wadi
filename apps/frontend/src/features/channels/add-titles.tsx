import { useQueries, useQuery } from '@tanstack/react-query'
import { Check, List, Plus, Search } from 'lucide-react'
import { useState } from 'react'

import { catalogQuery, catalogsQuery, listItemsQuery, listsQuery } from '@/api/queries'
import type { MediaPreview } from '@/api/types'
import { Artwork } from '@/components/artwork'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { rankMediaByQuery } from '@/features/catalog/fuzzy-search'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { cn } from '@/lib/utils'

import { sourceKey, type ChannelTitle, type Source } from './channels'
import { actionButton, Poster, PosterGrid, WhatPlays, type FrameProps } from './what-plays'

const isTitle = (type: string): type is ChannelTitle['type'] => type === 'movie' || type === 'series'
const http = (url?: string | null) => url && /^https?:/.test(url) ? url : undefined
function fromMedia(media: MediaPreview): ChannelTitle[] {
  return isTitle(media.type) ? [{ type: media.type, id: media.id, name: media.name, poster: http(media.poster), background: http(media.background), releaseInfo: media.releaseInfo?.slice(0, 40) }] : []
}
type Props = FrameProps & { chosen: Source[]; onToggle: (source: Source) => void; full: boolean; limit: number }
const mark = (added: boolean, className = '') => <span className={cn('grid size-8 shrink-0 place-items-center rounded-full', added ? 'bg-primary text-primary-foreground' : 'bg-black/70 text-white', className)}>{added ? <Check className="size-4" aria-hidden="true" /> : <Plus className="size-4" aria-hidden="true" />}</span>

/** Whole watchlists, or single shows and films. Stays open, so several can be added in a row. */
export function AddTitles(props: Props) { return props.tab === 'lists' ? <Lists {...props} /> : <Titles {...props} /> }

const Done = ({ onBack }: FrameProps) => <Button type="button" className={actionButton} onClick={onBack}>Done</Button>
const Full = ({ full, limit }: Props) => full ? <p role="status" className="mt-4 text-[13px] leading-5 text-muted-foreground">That is the most {limit === 10 ? 'a time slot' : 'a channel'} can hold ({limit}).</p> : null

function useLists() {
  const lists = useQuery(listsQuery())
  return { lists, items: useQueries({ queries: (lists.data ?? []).map(list => listItemsQuery(list.id)) }) }
}
function Lists(props: Props) {
  const { chosen, onToggle, full } = props, { lists, items } = useLists(), keys = new Set(chosen.map(sourceKey))
  return <WhatPlays {...props} action={<Done {...props} />} side={<><p className="text-sm leading-6 text-muted-foreground">Everything on a list plays, including what you add to it later.</p><Full {...props} /></>}>
    <h2 className="mb-5 text-2xl font-semibold tracking-tight max-[800px]:text-lg">Your lists</h2>
    {lists.error ? <p role="alert" className="text-muted-foreground">{lists.error.message}</p> : null}
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-5">{(lists.data ?? []).map((list, index) => {
      const source = { list: list.id, name: list.name }, added = keys.has(sourceKey(source)), titles = items[index]?.data ?? [], art = titles.filter(item => item.poster).slice(0, 4)
      return <li key={list.id}><button type="button" aria-pressed={added} disabled={full && !added} onClick={() => onToggle(source)} className="group w-full rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring disabled:opacity-50">
        <span className={cn('relative grid h-32 auto-cols-fr grid-flow-col overflow-hidden rounded-xl bg-foreground/5', added && 'ring-2 ring-primary')}>{art.length ? art.map(item => <Artwork key={item.id} src={item.poster ?? undefined} />) : <span className="grid place-items-center text-muted-foreground"><List className="size-7" aria-hidden="true" /></span>}{mark(added, 'absolute top-2 right-2')}</span>
        <span className="mt-2.5 block truncate text-[15px] font-medium">{list.name}</span><span className="mt-0.5 block text-[13px] text-muted-foreground">{titles.length} title{titles.length === 1 ? '' : 's'}</span>
      </button></li>
    })}</ul>
  </WhatPlays>
}

function Titles(props: Props) {
  const { chosen, onToggle, full } = props, { items } = useLists()
  const [query, setQuery] = useState('')
  const search = useDebouncedValue(query.trim()), searching = search.length > 1
  const catalogs = useQuery(catalogsQuery())
  const searchable = (catalogs.data ?? []).filter(entry => isTitle(entry.catalog.type) && entry.catalog.extra?.some(extra => extra.name === 'search'))
  const found = useQueries({ queries: searchable.map(entry => catalogQuery(entry.catalog.type, entry.catalog.id, { search }, searching)) })
  const saved = items.flatMap(result => result.data ?? []).map(item => ({ id: item.media_id, type: item.media_type, name: item.title, poster: item.poster ?? undefined, releaseInfo: item.release_info ?? undefined, raw: {} }))
  const titles = (searching ? rankMediaByQuery(found.flatMap(result => result.data ?? []), search).map(entry => entry.item) : [...new Map(saved.map(item => [`${item.type}:${item.id}`, item])).values()]).flatMap(fromMedia).slice(0, 40)
  const keys = new Set(chosen.map(sourceKey))
  const cell = (title: ChannelTitle) => {
    const added = keys.has(sourceKey(title))
    return <li key={sourceKey(title)} className="min-w-0"><button type="button" aria-pressed={added} aria-label={[title.name, title.type === 'series' ? 'series' : 'film', title.releaseInfo].filter(Boolean).join(', ')} disabled={full && !added} onClick={() => onToggle(title)} className={cn('relative w-full rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring disabled:opacity-50', added && '[&_.artwork]:ring-2 [&_.artwork]:ring-primary')}><Poster title={title} />{mark(added, 'absolute top-1.5 right-1.5')}</button></li>
  }
  // What was added stays in view while looking for more.
  const added = chosen.filter((source): source is ChannelTitle => !('list' in source))
  return <WhatPlays {...props} action={<Done {...props} />} side={<>
    <label className="flex h-[52px] items-center gap-2.5 rounded-xl bg-foreground/5 px-4 has-focus-visible:ring-2 has-focus-visible:ring-ring/40"><Search className="size-[18px] shrink-0 text-muted-foreground" aria-hidden="true" /><Input type="search" aria-label="Search shows and films" placeholder="Search shows and films" maxLength={120} value={query} onChange={event => setQuery(event.target.value)} className="h-full border-0 bg-transparent px-0 text-base focus-visible:ring-0 dark:bg-transparent" /></label>
    <Full {...props} />
    {added.length ? <div className="mt-7 max-[800px]:hidden"><h2 className="mb-2 text-sm font-medium">Added</h2><ul>{added.map(title => <li key={sourceKey(title)} className="flex items-center gap-3 py-1"><Artwork src={title.poster} fallback={title.background} className="h-11 w-8 shrink-0 rounded" /><span className="min-w-0 flex-1 truncate text-sm">{title.name}</span><Button type="button" variant="ghost" size="sm" aria-label={`Remove ${title.name}`} onClick={() => onToggle(title)}>Remove</Button></li>)}</ul></div> : null}
  </>}>
    <h2 className="mb-5 text-2xl font-semibold tracking-tight max-[800px]:mb-3 max-[800px]:text-lg">{searching ? 'Results' : 'From your lists'}</h2>
    {titles.length ? <PosterGrid>{titles.map(cell)}</PosterGrid> : <p role="status" className="py-6 text-muted-foreground">{!searching ? 'Search for a show or film to add it.' : found.some(result => result.isLoading) ? 'Searching…' : searchable.length ? 'No results found' : 'None of your addons can search. Pick from your lists instead.'}</p>}
  </WhatPlays>
}
