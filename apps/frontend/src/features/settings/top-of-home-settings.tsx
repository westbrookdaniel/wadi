import { useQuery } from '@tanstack/react-query'
import { Plus, Sparkle, X } from 'lucide-react'
import { topSources, type TopSource } from '../../../shared/top-of-home.js'
import { catalogQuery, listItemsQuery } from '@/api/queries'
import { Artwork } from '@/components/artwork'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { FeaturedTitles } from '../catalog/featured-film'
import { describeSource, useTopOfHome, writeTop } from '../catalog/top-of-home'
import { LoadError, PageHeader, Section, SettingRow, SettingsLoading, Switch } from './controls'
import { OptionsMenu } from './options-menu'
import { SortableList, SortableRow } from './sortable'
import { useHomeData, useHomeLayout, type HomeData } from './use-home-layout'

export function TopOfHomeSettings() {
  const { data, retry } = useHomeData()
  return <div className="settings-wide max-w-[900px]">
    <PageHeader title="Top of Home" back={{ to: '/settings/home', label: 'Home' }} />
    {data ? <TopForm {...data} /> : retry ? <LoadError onRetry={retry}>Couldn’t load your Home settings.</LoadError> : <SettingsLoading />}
  </div>
}

function TopForm({ saved, candidates }: HomeData) {
  const { layout, change } = useHomeLayout(saved), top = useTopOfHome(layout, candidates)
  const sources = topSources(layout.hero), ids = sources.map(source => source.key), none = !sources.some(source => source.on), rotate = layout.hero?.rotate ?? true
  const write = (control: string, update: (sources: TopSource[]) => TopSource[]) => change(control, current => writeTop(current, { sources: update(topSources(current.hero)) }))
  const remove = (key: string) => write(`source:${key}`, current => current.filter(source => source.key !== key))
  const available = [...(ids.includes('first') ? [describeSource('first', candidates)] : []), ...candidates.filter(row => row.kind !== 'continue').map(row => describeSource(row.key, candidates))]
  return <>
    <div className="mb-3">{top.shown ? <FeaturedTitles key={JSON.stringify(sources)} preview films={top.films} loading={top.loading} failed={top.failed} rotate={rotate} />
      : <p className="grid h-[300px] place-items-center rounded-[20px] border border-dashed border-border text-muted-foreground">No banner</p>}</div>
    <Section id="top-sources" className="mb-4">
      <SortableList label="Top of Home" ids={ids} onReorder={order => write('order', current => order.flatMap(key => current.filter(source => source.key === key)))}>
        {sources.map(({ key, on }) => {
          const { title, from, missing } = describeSource(key, candidates)
          return <SortableRow key={key} id={key} title={title} className="min-h-[72px] py-2.5">
            <SourcePicture sourceKey={key} candidates={candidates} />
            <span className="flex min-w-0 flex-1 items-center justify-between gap-4 max-[800px]:flex-col max-[800px]:items-stretch max-[800px]:gap-0">
              <span className={cn('min-w-0 truncate', missing ? 'text-muted-foreground' : 'font-medium')} title={title}>{title}</span>
              {from ? <span className="truncate text-sm text-muted-foreground min-[801px]:max-w-[40%] min-[801px]:shrink-0" title={from}>{from}</span> : null}
            </span>
            {missing ? <button type="button" aria-label={`Remove ${title}`} onClick={() => remove(key)} className="grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"><X className="size-5" aria-hidden="true" /></button>
              : <Switch label={`Show ${title}`} checked={on} onChange={on => write(`source:${key}`, current => current.map(source => source.key === key ? { key, on } : source))} />}
          </SortableRow>
        })}
      </SortableList>
      {available.length ? <div className="pt-4"><OptionsMenu label="Add to the top of Home" align="start" trigger={<Button type="button" variant="secondary" className="h-11 gap-2.5 rounded-xl px-4.5 text-[15px]"><Plus className="size-4.5" aria-hidden="true" />Add</Button>}
        options={available.map(({ key, title, from }) => ({ label: title, detail: from, checked: ids.includes(key), onSelect: () => ids.includes(key) ? remove(key) : write(`source:${key}`, current => [...current, { key, on: true }]) }))} /></div> : null}
    </Section>
    <Section>
      <SettingRow id="keep-rows" disabled={none}><Switch disabled={none} checked={layout.hero?.keepRows !== false} onChange={keepRows => change('keep-rows', current => writeTop(current, { keepRows }))} /></SettingRow>
      <SettingRow id="rotate-top" disabled={none}><Switch disabled={none} checked={rotate} onChange={rotate => change('rotate', current => writeTop(current, { rotate }))} /></SettingRow>
    </Section>
  </>
}

/** The first title, once something else on the page or Home has asked for it. */
function SourcePicture({ sourceKey, candidates }: { sourceKey: string; candidates: HomeData['candidates'] }) {
  const { entry, list } = describeSource(sourceKey, candidates), size = 'h-11 w-[58px] shrink-0 rounded-[9px]'
  const catalog = useQuery(catalogQuery(entry?.catalog.type ?? '', entry?.catalog.id ?? '', { addon_id: entry?.addon_id ?? '' }, false)).data?.find(film => film.background || film.poster)
  const saved = useQuery({ ...listItemsQuery(list?.id ?? null), enabled: false }).data?.find(item => item.poster)
  if (sourceKey === 'auto') return <span className={`grid place-items-center bg-linear-135 from-primary to-primary/35 text-primary-foreground ${size}`}><Sparkle className="size-5" aria-hidden="true" /></span>
  return <span aria-hidden="true" className="contents"><Artwork src={catalog?.background ?? catalog?.poster ?? saved?.poster ?? undefined} className={`${size} [&_svg]:size-5`} /></span>
}
