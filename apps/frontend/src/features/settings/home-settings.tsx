import { useMemo } from 'react'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { SlidersHorizontal } from 'lucide-react'
import { browseLayoutQuery, catalogQuery, catalogsQuery, listItemsQuery, listsQuery, picksQuery, queryKeys, updateBrowseLayout } from '@/api/queries'
import type { BrowseLayout, NewEpisodesPreferences } from '@/api/types'
import { Dialog, DialogDescription, DialogTitle, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { useAutosave } from '@/lib/autosave'
import { useAppStore } from '@/store/app-store'
import { useDeviceStore } from '@/store/device-store'
import { cn } from '@/lib/utils'
import { buildBrowseRowCandidates, createDefaultBrowseLayout, normalizeBrowseLayout, resolveOrderedBrowseRows, resolveVisibleBrowseRows, type BrowseRowCandidate } from '../catalog/browse-layout'
import { readMadeForYou, writeMadeForYou, type MadeForYou } from '../for-you/preferences'
import { defaultReleasePreferences } from '../catalog/release-feed'
import { ActionButton, LoadError, PageHeader, Section, SettingRow, SettingsLoading, Switch, ValueSelect } from './controls'
import { OptionsMenu } from './options-menu'
import { SortableList, SortableRow, moveOptions } from './sortable'
import { useDialogFor } from './settings-target'

type Mode = 'combined' | 'movie' | 'series'
const modes: [Mode, string][] = [['combined', 'Films and series'], ['movie', 'Films'], ['series', 'Series']]
const typeName = (type: string) => modes.find(([mode]) => mode === type)?.[1] ?? type[0]?.toUpperCase() + type.slice(1)

export function HomeSettings() {
  const catalogs = useQuery(catalogsQuery()), lists = useQuery(listsQuery()), layout = useQuery(browseLayoutQuery())
  const failed = [catalogs, lists, layout].filter(query => query.isError && !query.data)
  if (failed.length) return <><PageHeader title="Home" /><LoadError onRetry={() => failed.forEach(query => void query.refetch())}>Couldn’t load your Home settings.</LoadError></>
  if (!catalogs.data || !lists.data || !layout.data) return <><PageHeader title="Home" /><SettingsLoading /></>
  return <HomeForm saved={layout.data} candidates={buildBrowseRowCandidates(catalogs.data, lists.data)} />
}

function HomeForm({ saved, candidates }: { saved: BrowseLayout; candidates: BrowseRowCandidate[] }) {
  const client = useQueryClient(), profileId = useAppStore(state => state.activeProfileId), tvMode = useDeviceStore(state => state.tvMode)
  const { authRevision } = useAppStore.getState()
  const key = queryKeys.browseLayout
  const { value: layout, change } = useAutosave(JSON.stringify(['home', authRevision, profileId]), useMemo(() => normalizeBrowseLayout(saved), [saved]), async next => {
    const before = client.getQueryData<BrowseLayout>(key)
    await client.cancelQueries({ queryKey: key })
    // The server keeps the last switches when they are left out, so Undo and Reset have to name them.
    const result = normalizeBrowseLayout(await updateBrowseLayout({ ...next, madeForYou: { search: true, channels: true, ...next.madeForYou } }, profileId))
    await client.cancelQueries({ queryKey: key })
    client.setQueryData(key, result)
    // The guide is made again without, or with, the ready-made channels.
    if (readMadeForYou(next).channels !== readMadeForYou(before).channels) for (const queryKey of [['channels'], ['channels-refresh']]) void client.invalidateQueries({ queryKey })
    return result
  })
  const [episodesOpen, setEpisodesOpen] = useDialogFor(['follow-shows', 'release-days', 'release-badges', 'release-calendar', 'release-specials'])

  const hero = { hidden: false, source: 'auto', rotate: true, ...layout.hero }
  const sources = candidates.filter(row => row.kind === 'catalog' || row.kind === 'watchlist')
  const madeForYou = readMadeForYou(layout), choose = (choice: Partial<MadeForYou>) => change(Object.keys(choice)[0], current => writeMadeForYou(current, choice))
  const missing = !hero.hidden && !['auto', 'first'].includes(hero.source) && !sources.some(row => row.key === hero.source)
  const page = layout.pages.home
  const ordered = resolveOrderedBrowseRows(candidates, page)
  const rows = [...ordered.filter(row => row.kind === 'continue'), ...ordered.filter(row => row.kind !== 'continue')]
  const ids = rows.filter(row => row.kind !== 'continue').map(row => row.key)
  const changePage = (control: string, patch: (page: BrowseLayout['pages']['home']) => Partial<BrowseLayout['pages']['home']>) =>
    change(control, current => ({ ...current, pages: { ...current.pages, home: { ...current.pages.home, ...patch(current.pages.home) } } }))
  const reorder = (order: string[]) => changePage('order', () => ({ order }))
  const releases: NewEpisodesPreferences = { ...defaultReleasePreferences, ...layout.newEpisodes }
  const changeReleases = (patch: Partial<NewEpisodesPreferences>) => change(`releases:${Object.keys(patch)[0]}`, current => ({ ...current, newEpisodes: { ...defaultReleasePreferences, ...current.newEpisodes, ...patch } }))
  const lists = candidates.flatMap(row => row.list ? [row.list] : [])
  const listName = releases.listId ? lists.find(list => list.id === releases.listId)?.name ?? 'A list that’s gone' : 'All lists'

  const describe = (row: BrowseRowCandidate) => {
    if (row.kind === 'continue') return 'Always first'
    if (row.kind === 'new-episodes') return `${listName}, last ${releases.days} days`
    if (row.kind === 'watchlist') return 'Watchlist'
    const mode = page.catalogModes?.[row.key]
    const types = (row.catalogEntries?.length ?? 0) > 1 ? typeName(mode ?? 'combined') : typeName(row.catalogEntry?.catalog.type ?? '')
    return row.subtitle ? `${types} from ${row.subtitle}` : types
  }

  return <div className={cn('min-w-0', !tvMode && 'settings-wide grid gap-x-10 min-[1240px]:grid-cols-[minmax(0,620px)_220px]')}>
    <div className="min-w-0">
      <PageHeader title="Home" />
      <Section title="Made for you">
        <SettingRow id="top-of-home" help={tvMode ? 'Not shown in TV mode.' : missing ? 'That catalog or list is gone, so the first catalog is shown.' : madeForYou.topOfHome === 'auto' ? 'Picked from what you watch' : 'The big picture above your rows'}>
          <ValueSelect value={madeForYou.topOfHome} onChange={topOfHome => choose({ topOfHome })}
            options={[['auto', 'For you'], ['first', 'First catalog'], ...sources.map(row => [row.key, row.title] as const), ...(missing ? [[hero.source, 'No longer available'] as const] : []), ['off', 'Nothing']]} />
        </SettingRow>
        <SettingRow id="rotate-top" help="Moves to another title every few seconds" disabled={hero.hidden}>
          <Switch checked={hero.rotate} disabled={hero.hidden} onChange={rotate => change('rotate', current => ({ ...current, hero: { ...hero, rotate } }))} />
        </SettingRow>
        <SettingRow id="search-suggestions" help="Shown before you type"><Switch checked={madeForYou.search} onChange={search => choose({ search })} /></SettingRow>
        <SettingRow id="ready-channels" help={tvMode ? 'Channels aren’t in TV mode yet.' : 'Your own channels are always in the guide'}><Switch checked={madeForYou.channels} onChange={channels => choose({ channels })} /></SettingRow>
      </Section>

      <Section id="home-rows" title="Rows">
        <SortableList label="Home rows" ids={ids} onReorder={reorder}>
          {rows.map(row => {
            const hidden = page.hidden.includes(row.key), both = (row.catalogEntries?.length ?? 0) > 1
            const menu = <OptionsMenu label={`Options for ${row.title}`} options={[
              ...(row.kind === 'new-episodes' ? [{ label: 'New episodes options', icon: SlidersHorizontal, onSelect: () => setEpisodesOpen(true) }] : []),
              ...(both ? modes.map(([mode, label]) => ({ label, checked: (page.catalogModes?.[row.key] ?? 'combined') === mode, onSelect: () => changePage(`mode:${row.key}`, current => ({ catalogModes: { ...current.catalogModes, [row.key]: mode } })) })) : []),
              ...(tvMode ? [] : moveOptions(row.key, ids, reorder)),
            ]} />
            return <SortableRow key={row.key} id={row.key} title={row.title} ids={ids} onReorder={reorder} fixed={row.kind === 'continue'} className="min-h-[60px] py-2">
              <div className={cn('min-w-0 flex-1', hidden && 'opacity-50')}><p className="truncate font-medium" title={row.title}>{row.title}</p><p className="truncate text-[13px] text-muted-foreground">{describe(row)}</p></div>
              {row.kind === 'continue' || tvMode && !both && row.kind !== 'new-episodes' ? null : both ? <span data-setting="row-types">{menu}</span> : menu}
              <Switch label={`Show ${row.title}`} checked={!hidden} onChange={show => changePage(`show:${row.key}`, current => ({ hidden: show ? current.hidden.filter(item => item !== row.key) : [...current.hidden, row.key] }))} />
            </SortableRow>
          })}
        </SortableList>
        {sources.length ? null : <p className="pt-3 text-[13px] text-muted-foreground">Rows from your addons and watchlists will show up here.</p>}
      </Section>
      <Section><SettingRow id="reset-home" help="Puts everything on this page back to how it started"><ActionButton onClick={() => change('reset', createDefaultBrowseLayout)}>Reset</ActionButton></SettingRow></Section>
    </div>
    {tvMode ? null : <HomePreview layout={layout} candidates={candidates} />}

    <Dialog open={episodesOpen} onOpenChange={setEpisodesOpen}>
      <ReturnFocusDialogContent className="settings sm:max-w-lg">
        <div className="grid gap-1 pr-8"><DialogTitle>New episodes</DialogTitle><DialogDescription>Which releases count, and where they show up.</DialogDescription></div>
        <div>
          <SettingRow dense id="follow-shows"><ValueSelect value={releases.listId || 'all'} onChange={list => changeReleases({ listId: list === 'all' ? '' : list })} options={[['all', 'All lists'], ...lists.map(list => [list.id, list.name] as const), ...(releases.listId && !lists.some(list => list.id === releases.listId) ? [[releases.listId, listName] as const] : [])]} /></SettingRow>
          <SettingRow dense id="release-days"><ValueSelect value={String(releases.days)} onChange={days => changeReleases({ days: Number(days) })} options={[...new Set([7, 14, 30, 90, releases.days])].map(days => [String(days), `Last ${days} days`])} /></SettingRow>
          <SettingRow dense id="release-badges"><Switch checked={releases.showBadges} onChange={showBadges => changeReleases({ showBadges })} /></SettingRow>
          <SettingRow dense id="release-calendar"><Switch checked={releases.showCalendar} onChange={showCalendar => changeReleases({ showCalendar })} /></SettingRow>
          <SettingRow dense id="release-specials"><Switch checked={releases.includeSpecials} onChange={includeSpecials => changeReleases({ includeSpecials })} /></SettingRow>
        </div>
      </ReturnFocusDialogContent>
    </Dialog>
  </div>
}

/** A sketch of Home. It borrows posters that are already loaded and never asks an addon for more. */
function HomePreview({ layout, candidates }: { layout: BrowseLayout; candidates: BrowseRowCandidate[] }) {
  const visible = resolveVisibleBrowseRows(candidates, layout.pages.home)
  const rows = visible.filter(row => row.kind !== 'continue').slice(0, 4)
  const picks = useQuery({ ...picksQuery(), enabled: false }).data?.items, forYou = readMadeForYou(layout).topOfHome === 'auto'
  const heroRow = candidates.find(row => row.key === layout.hero?.source) ?? candidates.find(row => row.kind === 'catalog')
  const shown = [...new Map([...(heroRow ? [heroRow] : []), ...rows].map(row => [row.key, row])).values()]
  const catalogRows = shown.filter(row => row.catalogEntries?.length), listRows = shown.filter(row => row.list)
  const catalogs = useQueries({ queries: catalogRows.map(row => { const { addon_id, catalog } = row.catalogEntries![0]; return catalogQuery(catalog.type, catalog.id, { addon_id }, false) }) })
  const lists = useQueries({ queries: listRows.map(row => ({ ...listItemsQuery(row.list!.id), enabled: false })) })
  const art = (row: BrowseRowCandidate | undefined) => (row ? catalogs[catalogRows.indexOf(row)]?.data ?? lists[listRows.indexOf(row)]?.data ?? [] : []).flatMap(item => item.poster ? [item.poster] : [])
  const showHero = !layout.hero?.hidden && Boolean(heroRow), showContinue = visible.some(row => row.kind === 'continue')
  return <aside aria-hidden="true" className="sticky top-9 mt-[58px] hidden self-start overflow-hidden rounded-[18px] border border-border bg-muted/40 p-3 min-[1240px]:block">
    {showHero || showContinue ? <div className="mb-4 flex h-[84px] gap-1.5">
      {showHero ? <div className="relative flex-[2.6] overflow-hidden rounded-lg bg-foreground/15"><Poster src={forYou && picks?.length ? picks[0].facts.background ?? picks[0].facts.poster : art(heroRow)[0]} /><span className="absolute inset-x-2 bottom-1.5 truncate text-[9px] font-semibold text-white [text-shadow:0_1px_3px_#000]">{forYou ? 'For you' : heroRow?.title}</span></div> : null}
      {showContinue ? <div className="grid flex-1 gap-1 rounded-lg bg-muted p-1.5">{[0, 1, 2].map(item => <span key={item} className="rounded bg-foreground/15" />)}</div> : null}
    </div> : null}
    {rows.map(row => <div key={row.key} className="mb-3 last:mb-0"><p className="mb-1.5 truncate text-[9px] font-semibold">{row.title}</p><div className="flex gap-1.5">{[0, 1, 2, 3, 4].map(item => <div key={item} className="relative h-[60px] w-[42px] shrink-0 overflow-hidden rounded-md bg-foreground/15"><Poster src={art(row)[item]} /></div>)}</div></div>)}
    {rows.length ? null : <p className="py-4 text-center text-xs text-muted-foreground">No rows are on.</p>}
  </aside>
}
function Poster({ src }: { src?: string }) {
  return src ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" className="absolute inset-0 size-full object-cover" onError={event => { event.currentTarget.hidden = true }} /> : null
}
