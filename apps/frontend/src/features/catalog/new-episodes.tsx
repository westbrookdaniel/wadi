import { useContext, useRef, type ComponentType, type HTMLAttributes, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { MediaPreview } from '@/api/types'
import { Artwork } from '@/components/artwork'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { useClearNewEpisodes, type NewEpisodes } from './new-episodes-state'
import { dayLabel, episodeLine, releaseDay, ReleaseContext, type NewShow } from './release-feed'

export type OpenMedia = (media: MediaPreview, videoId?: string | null) => void
/** The heading and the list, for any panel that is a dialog. */
export function NewEpisodesPanel({ list, title: Title, days = false, className, onOpenMedia }: { list: NewEpisodes; title: ComponentType<HTMLAttributes<HTMLElement>>; /** Under headings for each day. */ days?: boolean; className?: string; onOpenMedia: OpenMedia }) {
  const { waiting, failed, reload } = useContext(ReleaseContext), clear = useClearNewEpisodes(), panel = useRef<HTMLDivElement>(null)
  const { entries, isNew, setOpen } = list
  const focusPanel = () => panel.current?.closest<HTMLElement>('[role="dialog"]')?.focus()
  const open = ({ show, episodes }: NewShow) => {
    setOpen(false)
    onOpenMedia({ id: show.media_id, type: 'series', name: show.title, poster: show.poster ?? undefined, raw: { id: show.media_id, type: 'series' } }, episodes[0].id)
  }
  const clearOne = (entry: NewShow, line: HTMLElement) => {
    // The keyboard carries on from the next line.
    const lines = [...panel.current?.querySelectorAll('li') ?? []], at = lines.findIndex(item => item.contains(line)), next = lines[at + 1] ?? lines[at - 1]
    if (next) next.querySelector<HTMLElement>('[data-clear]')?.focus()
    else focusPanel()
    clear({ shows: [entry] })
  }
  const groups: { day: number; entries: NewShow[] }[] = []
  for (const entry of entries) {
    const day = days ? releaseDay(entry.episodes.at(-1)!) : 0
    if (groups.at(-1)?.day === day) groups.at(-1)!.entries.push(entry)
    else groups.push({ day, entries: [entry] })
  }
  return <div ref={panel} className={cn('flex min-h-0 flex-col', className)}>
    <div className="flex min-h-9 shrink-0 items-center justify-between gap-3 px-2.5 pb-1">
      <Title className="text-[21px] leading-tight font-semibold tracking-[-0.02em]">New episodes</Title>
      {entries.length ? <button type="button" className="-mr-2 min-h-9 shrink-0 rounded-lg px-2 text-[14.5px] font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring" onClick={() => { focusPanel(); clear({ shows: entries }) }}>Clear all</button> : null}
    </div>
    <div className="-mx-3 -mb-3.5 min-h-0 overflow-y-auto overscroll-contain px-3 pb-3.5" aria-busy={waiting || undefined}>
      {groups.map(({ day, entries }) => <section key={day} aria-label={days ? undefined : 'New episodes'}>
        {days ? <h3 className="px-2.5 pt-3.5 pb-1.5 text-sm font-semibold text-muted-foreground">{dayLabel(day)}</h3> : null}
        <ul className="m-0 list-none p-0">{entries.map(entry => <Line key={entry.show.media_id} entry={entry} isNew={isNew(entry)} onOpen={() => open(entry)} onClear={line => clearOne(entry, line)} />)}</ul>
      </section>)}
      {waiting ? Array.from({ length: Math.max(0, 3 - entries.length) }, (_, index) => <div key={index} className="grid grid-cols-[118px_minmax(0,1fr)] items-center gap-3.5 px-2.5 py-2"><Skeleton className="aspect-video rounded-[10px]" /><Skeleton className="h-4 w-2/3 rounded" /></div>) : null}
      {entries.length || waiting ? null : <div className="grid justify-items-center gap-3 px-2.5 py-10 text-[15px] text-muted-foreground" role="status">{failed ? <>Couldn’t load<Button variant="secondary" size="sm" type="button" onClick={reload}>Try again</Button></> : 'Nothing new'}</div>}
    </div>
  </div>
}

function Line({ entry: { show, episodes }, isNew, onOpen, onClear }: { entry: NewShow; isNew: boolean; onOpen: () => void; onClear: (line: HTMLElement) => void }) {
  const several = episodes.length > 1, line = several ? `${episodes.length} episodes` : episodeLine(episodes[0])
  return <li className="group/line relative rounded-2xl hover:bg-muted has-[:focus-visible]:bg-muted">
    <button type="button" onClick={onOpen} className="grid w-full grid-cols-[118px_minmax(0,1fr)] items-center gap-3.5 rounded-2xl py-2 pr-13 pl-2.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:pr-16">
      <Picture stacked={several}><Artwork src={episodes[0].thumbnail} fallback={show.poster ?? undefined} className="aspect-video rounded-[10px]" /></Picture>
      <span className="min-w-0"><span className="block truncate text-[15.5px] leading-[1.3] font-semibold tracking-[-0.01em]" title={show.title}>{show.title}</span><span className="block truncate text-sm text-muted-foreground" title={line}>{line}</span>{isNew ? <span className="sr-only">New</span> : null}</span>
    </button>
    {isNew ? <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-[21px] size-[9px] -translate-y-1/2 rounded-full bg-primary pointer-fine:group-hover/line:opacity-0 pointer-fine:group-has-[:focus-visible]/line:opacity-0 pointer-coarse:right-12" /> : null}
    <button type="button" data-clear aria-label={`Clear ${show.title}`} onClick={event => onClear(event.currentTarget)} className="absolute top-1/2 right-2.5 grid size-8 -translate-y-1/2 place-items-center rounded-[9px] text-muted-foreground opacity-0 group-hover/line:opacity-100 group-has-[:focus-visible]/line:opacity-100 hover:bg-foreground/10 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:right-0.5 pointer-coarse:size-11 pointer-coarse:opacity-100"><X className="size-[18px]" aria-hidden="true" /></button>
  </li>
}

/** Several episodes look like a pile, with two more pictures showing behind this one. */
function Picture({ stacked, children }: { stacked: boolean; children: ReactNode }) {
  return stacked ? <span className="relative isolate block before:absolute before:inset-x-3.5 before:-top-[9px] before:-z-10 before:h-5 before:rounded-[10px] before:border before:border-border before:bg-muted before:opacity-60 after:absolute after:inset-x-[7px] after:-top-[5px] after:-z-10 after:h-5 after:rounded-[10px] after:border after:border-border after:bg-muted">{children}</span> : <span className="block">{children}</span>
}
