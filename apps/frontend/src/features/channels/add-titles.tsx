import { useQueries, useQuery } from '@tanstack/react-query'
import { Check, List, Plus, Search } from 'lucide-react'
import { useState } from 'react'

import { catalogQuery, catalogsQuery, listItemsQuery, listsQuery } from '@/api/queries'
import type { MediaPreview } from '@/api/types'
import { Artwork } from '@/components/artwork'
import { Dialog, DialogDescription, DialogTitle, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { rankMediaByQuery } from '@/features/catalog/fuzzy-search'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { cn } from '@/lib/utils'

import { sourceKey, type ChannelTitle, type Source } from './channels'

const isTitle = (type: string): type is ChannelTitle['type'] => type === 'movie' || type === 'series'
const http = (url?: string | null) => url && /^https?:/.test(url) ? url : undefined
function fromMedia(media: MediaPreview): ChannelTitle[] {
  return isTitle(media.type) ? [{ type: media.type, id: media.id, name: media.name, poster: http(media.poster), background: http(media.background), releaseInfo: media.releaseInfo?.slice(0, 40) }] : []
}

/** Pick shows, films or whole watchlists. Stays open, so several can be added in a row. */
export function AddTitles({ open, onOpenChange, chosen, onToggle, limit }: { open: boolean; onOpenChange: (open: boolean) => void; chosen: Source[]; onToggle: (source: Source) => void; limit: number }) {
  const [query, setQuery] = useState('')
  const search = useDebouncedValue(query.trim())
  const lists = useQuery({ ...listsQuery(), enabled: open })
  const items = useQueries({ queries: (lists.data ?? []).map(list => ({ ...listItemsQuery(list.id), enabled: open })) })
  const catalogs = useQuery({ ...catalogsQuery(), enabled: open })
  const searchable = (catalogs.data ?? []).filter(entry => isTitle(entry.catalog.type) && entry.catalog.extra?.some(extra => extra.name === 'search'))
  const found = useQueries({ queries: searchable.map(entry => catalogQuery(entry.catalog.type, entry.catalog.id, { search }, open && search.length > 1)) })
  const searching = search.length > 1
  const saved = items.flatMap(result => result.data ?? []).map(item => ({ id: item.media_id, type: item.media_type, name: item.title, poster: item.poster ?? undefined, releaseInfo: item.release_info ?? undefined, raw: {} }))
  const titles = (searching ? rankMediaByQuery(found.flatMap(result => result.data ?? []), search).map(entry => entry.item) : [...new Map(saved.map(item => [`${item.type}:${item.id}`, item])).values()]).flatMap(fromMedia).slice(0, 40)
  const keys = new Set(chosen.map(sourceKey)), full = chosen.length >= limit
  const row = (source: Source, detail: string, art: React.ReactNode) => {
    const added = keys.has(sourceKey(source))
    return <li key={sourceKey(source)}><button type="button" aria-pressed={added} disabled={full && !added} onClick={() => onToggle(source)} className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-50">
      {art}<span className="min-w-0 flex-1"><span className="block truncate font-medium">{source.name}</span><span className="block truncate text-xs text-muted-foreground">{detail}</span></span>
      <span className={cn('grid size-7 shrink-0 place-items-center rounded-full', added ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>{added ? <Check className="size-4" aria-hidden="true" /> : <Plus className="size-4" aria-hidden="true" />}</span>
    </button></li>
  }
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <ReturnFocusDialogContent className="grid-rows-[auto_auto_minmax(0,1fr)] h-[min(640px,calc(100dvh-2rem))] gap-4 overflow-hidden sm:max-w-lg">
      <div><DialogTitle>Add shows and films</DialogTitle><DialogDescription className="mt-1 text-xs">{full ? `That is the most a channel can hold (${limit}).` : 'Search your addons, or pick from your lists.'}</DialogDescription></div>
      <div className="flex items-center gap-2 rounded-lg border border-input bg-background px-3"><Search className="size-4 text-muted-foreground" aria-hidden="true" /><Input type="search" autoFocus aria-label="Search shows and films" placeholder="Search" maxLength={120} value={query} onChange={event => setQuery(event.target.value)} className="border-0 bg-transparent px-0 focus-visible:ring-0" /></div>
      <div className="-mx-2 min-h-0 overflow-y-auto">
        {!searching && lists.data?.length ? <section aria-label="Whole lists"><h3 className="px-2 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">Whole lists</h3><ul>{lists.data.map((list, index) => row({ list: list.id, name: list.name }, `${items[index]?.data?.length ?? 0} titles, and whatever you add later`, <span className="grid h-12 w-[72px] shrink-0 place-items-center rounded-md bg-muted"><List className="size-5 text-muted-foreground" aria-hidden="true" /></span>))}</ul></section> : null}
        {titles.length ? <section aria-label={searching ? 'Results' : 'From your lists'}>{!searching ? <h3 className="px-2 pt-3 pb-1.5 text-xs font-medium text-muted-foreground">From your lists</h3> : null}
          <ul>{titles.map(title => row(title, [title.type === 'series' ? 'Series' : 'Film', title.releaseInfo].filter(Boolean).join(', '), <Artwork src={title.background} fallback={title.poster} className="h-12 w-[72px] shrink-0 rounded-md" />))}</ul></section> : null}
        {searching && !titles.length ? <p role="status" className="px-2 py-8 text-center text-muted-foreground">{found.some(result => result.isLoading) ? 'Searching…' : searchable.length ? 'No results found' : 'None of your addons can search. Pick from your lists instead.'}</p> : null}
      </div>
    </ReturnFocusDialogContent>
  </Dialog>
}
