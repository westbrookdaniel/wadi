import { useContext, useRef, type ComponentType, type HTMLAttributes, type PointerEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { MediaPreview } from '@/api/types'
import { Artwork } from '@/components/artwork'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useSwipeAway } from '@/hooks/use-swipe-away'
import { cn } from '@/lib/utils'
import { hasSeen, useSpoilers } from '../media/spoilers'
import { useClearNewEpisodes, type NewEpisodes } from './new-episodes-state'
import { dayLabel, episodeLine, releaseDay, ReleaseContext, type NewShow } from './release-feed'

export type OpenMedia = (media: MediaPreview, videoId?: string | null) => void
/** The heading and the list, for any panel that is a dialog. */
export function NewEpisodesPanel({ list, title: Title, sheet = false, onOpenMedia }: { list: NewEpisodes; title: ComponentType<HTMLAttributes<HTMLElement>>; /** On a phone the sheet scrolls, lines are swiped away and there are no days. */ sheet?: boolean; onOpenMedia: OpenMedia }) {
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
    const day = sheet ? 0 : releaseDay(entry.episodes.at(-1)!)
    if (groups.at(-1)?.day === day) groups.at(-1)!.entries.push(entry)
    else groups.push({ day, entries: [entry] })
  }
  return <div ref={panel} className={cn('flex min-h-0 flex-col', sheet && '-mx-2.5')}>
    <div className={cn('flex min-h-9 shrink-0 items-center justify-between gap-3 px-2.5 pb-1', sheet && 'sticky top-2 z-10 min-h-12 bg-popover')}>
      <Title className="text-[21px] leading-tight font-semibold tracking-[-0.02em]">New episodes</Title>
      {entries.length ? <button type="button" className="-mr-2 min-h-9 shrink-0 rounded-lg px-2 text-[14.5px] font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring" onClick={() => { focusPanel(); clear({ shows: entries }) }}>Clear all</button> : null}
    </div>
    <div className={sheet ? undefined : '-mx-3 -mb-3.5 min-h-0 overflow-y-auto overscroll-contain px-3 pb-3.5'} aria-busy={waiting || undefined}>
      {groups.map(({ day, entries }) => <section key={day} aria-label={sheet ? 'New episodes' : undefined}>
        {sheet ? null : <h3 className="px-2.5 pt-3.5 pb-1.5 text-sm font-semibold text-muted-foreground">{dayLabel(day)}</h3>}
        <ul className="m-0 list-none p-0">{entries.map(entry => <Line key={entry.show.media_id} entry={entry} swipes={sheet} isNew={isNew(entry)} onOpen={() => open(entry)} onClear={line => clearOne(entry, line)} />)}</ul>
      </section>)}
      {waiting ? Array.from({ length: Math.max(0, 3 - entries.length) }, (_, index) => <div key={index} className="grid grid-cols-[min(118px,30vw)_minmax(0,1fr)] items-center gap-3.5 px-2.5 py-2"><Skeleton className="aspect-video rounded-[10px]" /><Skeleton className="h-4 w-2/3 rounded" /></div>) : null}
      {entries.length || waiting ? null : <div className="grid justify-items-center gap-3 px-2.5 py-10 text-[15px] text-muted-foreground" role="status">{failed ? <>Couldn’t load<Button variant="secondary" size="sm" type="button" onClick={reload}>Try again</Button></> : 'Nothing new'}</div>}
    </div>
  </div>
}

/** The phone's own swipe back starts closer to the edge than this. */
const EDGE = 28
function Line({ entry: { show, episodes }, swipes, isNew, onOpen, onClear }: { entry: NewShow; swipes: boolean; isNew: boolean; onOpen: () => void; onClear: (line: HTMLElement) => void }) {
  const { hidesPicture, hidesTitle } = useSpoilers(), first = episodes[0], seen = hasSeen(first)
  const several = episodes.length > 1, line = several ? `${episodes.length} episodes` : episodeLine(hidesTitle(seen) ? { ...first, title: '' } : first) || 'Episode'
  const swipe = useSwipeAway({ sideways: true, down: false, far: 110, onAway: (element, _, direction) => {
    element.style.transition = 'translate 180ms ease-out, opacity 180ms ease-out'
    element.style.translate = `${direction * 100}% 0`
    element.style.opacity = '0'
    window.setTimeout(() => onClear(element), 180)
  } })
  const start = (event: PointerEvent<HTMLElement>) => { if (event.clientX > EDGE && event.clientX < window.innerWidth - EDGE) swipe.onPointerDown(event) }
  return <li {...(swipes ? { ...swipe, onPointerDown: start } : undefined)} className={cn('group/line relative rounded-2xl has-[:focus-visible]:bg-muted', swipes ? 'touch-pan-y pointer-fine:hover:bg-muted' : 'hover:bg-muted')}>
    <button type="button" onClick={onOpen} className="grid w-full grid-cols-[min(118px,30vw)_minmax(0,1fr)] items-center gap-3.5 rounded-2xl py-2 pr-13 pl-2.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:pr-16">
      <Picture stacked={several}><Artwork src={first.thumbnail} spoiler={hidesPicture(seen)} fallback={show.poster ?? undefined} className="aspect-video rounded-[10px]" /></Picture>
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
