import { useIsPhone } from '@/hooks/use-media-query'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Bookmark, Info, Pencil, Play, Plus, RefreshCw, RotateCcw } from 'lucide-react'
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

import { Artwork } from '@/components/artwork'
import { EmptyState, ErrorState } from '@/components/status'
import { buttons } from '@/features/controller/buttons'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/components/ui/toast-context'
import { useMadeForYou } from '@/features/for-you/preferences'
import { OptionsMenu } from '@/features/settings/options-menu'
import { cn } from '@/lib/utils'

import { clockTime, keepChannel, lineup, numberColour, onNow, programmeLine, refreshGuide, somethingElse, toMedia, updateGuide, useGuide, useNow, type Channel, type OpenMedia, type Programme } from './channels'
import { useSafeProgramme } from './use-safe-programme'

const HALF_HOUR = 1800, MINUTE_WIDTH = 8.2, HOURS = 12
const left = (seconds: number) => seconds / 60 * MINUTE_WIDTH

type Handlers = { onWatch: (id: string, startOver?: boolean) => void; onEdit: (id?: string) => void; onOpenMedia: OpenMedia }

export function GuidePage(handlers: Handlers) {
  const { guide, failed, isOld, isLoading, isFilling, refresh } = useGuide()
  const phone = useIsPhone()
  if (failed) return <div className="p-6"><ErrorState title="Couldn’t load channels" onRetry={refresh} /></div>
  if (isLoading || !guide) return <GuideSkeleton phone={phone} />
  if (!guide.channels.length) return <NoChannels ready={guide.ready} onReady={refresh} onNew={() => handlers.onEdit()} />
  const note = isOld ? <ErrorState title="Couldn’t update channels" onRetry={refresh} /> : isFilling ? <p role="status" className="text-xs text-muted-foreground">Finding episodes for your channels…</p> : null
  return phone ? <OnNow channels={guide.channels} isOld={isOld} note={note} {...handlers} /> : <Timetable channels={guide.channels} ready={guide.ready} isOld={isOld} note={note} {...handlers} />
}

function useChannelActions() {
  const client = useQueryClient()
  const { toast } = useToast()
  const failed = () => toast({ title: 'That did not work. Try again.', tone: 'error' })
  const keep = useMutation({ mutationFn: (channel: Channel) => keepChannel(channel.id), onSuccess: saved => {
    updateGuide(client, saved)
    toast({ title: `${saved.name} is now one of your channels` })
    // Another made for you channel takes its place.
    void refreshGuide(client)
  }, onError: failed })
  const swap = useMutation({ mutationFn: (channel: Channel) => somethingElse(channel.id), onSuccess: saved => updateGuide(client, saved), onError: failed })
  return { keep, swap }
}

function Timetable({ channels, ready, isOld, note, onWatch, onEdit, onOpenMedia }: Handlers & { channels: Channel[]; ready: boolean; isOld: boolean; note: ReactNode }) {
  const now = useNow(10)
  const { keep, swap } = useChannelActions(), { safe, picture } = useSafeProgramme()
  const [chosen, setChosen] = useState<{ channel: string; item: number } | null>(null)
  const from = Math.floor(now / HALF_HOUR) * HALF_HOUR
  const channel = channels.find(entry => entry.id === chosen?.channel) ?? channels.find(entry => onNow(entry, now)) ?? channels[0]
  const items = lineup(channel, now), current = onNow(channel, now)
  const item = items.find(entry => entry.id === chosen?.item && channel.id === chosen.channel && entry.end > now) ?? current ?? items.find(entry => entry.start > now)
  const isOn = Boolean(item && item.id === current?.id)
  const groups = [{ title: 'Made for you', channels: channels.filter(entry => entry.kind === 'ready') }, { title: 'Your channels', channels: channels.filter(entry => entry.kind === 'own') }].filter(group => group.channels.length)

  // Arrow keys move through the timetable: along a channel, or to what is on at the same time on the next one.
  const grid = useRef<HTMLDivElement>(null)
  const beside = (key: string, from: Element | null) => {
    const cell = from?.closest<HTMLElement>('[data-cell]')
    if (!cell || !grid.current) return
    const rows = [...grid.current.querySelectorAll<HTMLElement>('[data-row]')], row = rows.findIndex(entry => entry.contains(cell))
    const cells = (index: number) => [...rows[index]?.querySelectorAll<HTMLElement>('[data-cell]') ?? []]
    if (key === 'ArrowLeft' || key === 'ArrowRight') return cells(row)[cells(row).indexOf(cell) + (key === 'ArrowRight' ? 1 : -1)]
    const middle = Math.max(Number(cell.dataset.start), now) + 1, step = key === 'ArrowDown' ? 1 : -1
    let next: HTMLElement | undefined
    for (let index = row + step; !next && index >= 0 && index < rows.length; index += step) next = cells(index).find(entry => Number(entry.dataset.end) > middle) ?? cells(index).at(-1)
    return next
  }
  const move = (event: KeyboardEvent) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) || !(event.target instanceof HTMLElement) || !event.target.closest('[data-cell]')) return
    event.preventDefault()
    const next = beside(event.key, event.target)
    next?.focus()
    next?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }
  // Going up to its buttons would select every channel on the way.
  const about = useRef<HTMLDivElement>(null)
  const to = (next: HTMLElement | undefined) => next && { run: () => next.focus({ preventScroll: true }) }
  const pad = buttons(() => ({
    up: to(beside('ArrowUp', document.activeElement)), down: to(beside('ArrowDown', document.activeElement)),
    a: isOn ? { label: 'Watch', run: () => onWatch(channel.id) } : item && { label: 'Details', run: () => onOpenMedia(toMedia(item.media), item.video) },
    y: { label: 'Options', run: () => about.current?.querySelector('button')?.focus({ preventScroll: true }) },
  }))

  return <div className="relative grid min-h-svh grid-rows-[auto_1fr]">
    <section aria-label="Selected programme" className="relative isolate min-h-[min(400px,62svh)] overflow-hidden px-[50px] pt-[min(56px,8svh)] pb-[min(40px,6svh)]">
      <div key={`${channel.id}:${item?.id}`} className="absolute inset-y-0 right-0 -z-10 w-[72%] animate-in fade-in-0 duration-300 motion-reduce:animate-none">
        {item ? <Artwork eager {...picture(item, true)} className="size-full mask-[linear-gradient(90deg,transparent,rgb(0_0_0/45%)_38%,#000_75%),linear-gradient(0deg,transparent_2%,#000_55%)] mask-intersect [&_img]:object-[center_30%]" /> : null}
      </div>
      <div className="absolute top-8 right-9 flex gap-2.5">
        {channel.kind === 'own' ? <Button variant="secondary" className="shadow-sm" onClick={() => onEdit(channel.id)}><Pencil aria-hidden="true" /> Edit</Button> : null}
        <Button variant="secondary" className="shadow-sm" onClick={() => onEdit()}><Plus aria-hidden="true" /> New channel</Button>
      </div>
      <p className={cn('flex gap-2 text-sm font-medium', numberColour[channel.colour])}><span className="font-semibold tabular-nums">{channel.number}</span>{channel.name}</p>
      {item ? <>
        <h1 className="mt-3 line-clamp-2 max-w-[560px] text-[clamp(2rem,3.6vw,3.6rem)] leading-[1.06] font-semibold tracking-tight">{item.media.name}</h1>
        <p className="mt-4 line-clamp-2 max-w-[520px] text-[15px] leading-6 text-foreground/80">{describe(channel, safe(item), isOn)}</p>
        <div ref={about} className="mt-6 flex flex-wrap gap-2.5">
          {isOn ? <Button size="lg" onClick={() => onWatch(channel.id)}><Play className="fill-current" aria-hidden="true" /> {channel.mode === 'waits' ? channel.position ? 'Resume' : 'Watch' : 'Join now'}</Button> : null}
          {isOn && (channel.mode === 'going' || channel.position) ? <Button size="lg" variant="secondary" onClick={() => onWatch(channel.id, true)}><RotateCcw aria-hidden="true" /> Start over</Button> : null}
          {isOn && channel.forYou ? <Button size="lg" variant="secondary" disabled={swap.isPending} onClick={() => { setChosen(null); swap.mutate(channel) }}><RefreshCw className={cn(swap.isPending && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" /> Something else</Button> : null}
          <Button size="lg" variant="secondary" onClick={() => onOpenMedia(toMedia(item.media), item.video)}><Info aria-hidden="true" /> Details</Button>
          {channel.kind === 'ready' ? <Button size="lg" variant="ghost" disabled={keep.isPending} onClick={() => keep.mutate(channel)}><Bookmark aria-hidden="true" /> Keep this channel</Button> : null}
        </div>
      </> : <>
        <h1 className="mt-3 text-[clamp(2rem,3.6vw,3.6rem)] leading-[1.06] font-semibold tracking-tight">Nothing on yet</h1>
        {isOld ? null : <p className="mt-4 max-w-[520px] text-[15px] leading-6 text-foreground/80">{channel.pending ? 'Wadi is still finding episodes for this channel.' : 'None of your addons has episodes for what is on this channel.'}</p>}
      </>}
    </section>

    <div ref={pad} className="min-w-0 pb-10">
      {isOld ? <div className="px-[50px] pb-4">{note}</div> : null}
      <div ref={grid} onKeyDown={move} className="guide-scroll relative overflow-x-auto overscroll-x-contain" tabIndex={-1}>
        <div className="relative" style={{ width: 250 + left(HOURS * 3600) }}>
          <div className="relative ml-[250px] h-9 text-[13px] text-muted-foreground tabular-nums" aria-hidden="true">
            {Array.from({ length: HOURS * 2 }, (_, index) => from + index * HALF_HOUR).map(time => time - now > -480 && time - now < 220 ? null : <span key={time} className="absolute top-1.5" style={{ left: left(time - from) }}>{clockTime(time)}</span>)}
            <span className="absolute top-0.5 z-20 -translate-x-1/2 rounded-md bg-primary px-2.5 py-1 font-semibold text-primary-foreground" style={{ left: Math.max(26, left(now - from)) }}>{clockTime(now)}</span>
          </div>
          <div className="pointer-events-none absolute top-9 bottom-0 z-10 w-0.5 bg-primary" style={{ left: 250 + left(now - from) }} aria-hidden="true" />
          {groups.map(group => <section key={group.title} aria-label={group.title}>
            {groups.length > 1 || ready ? <h2 className="sticky left-0 w-[250px] px-[50px] pt-4 pb-2 text-[13px] font-medium text-muted-foreground">{group.title}</h2> : null}
            {group.channels.map(entry => <div key={entry.id} data-row className="relative mb-1.5 h-[70px]" role="group" aria-label={`Channel ${entry.number}, ${entry.name}`}>
              <div className="sticky left-0 z-[15] flex h-full w-[244px] items-center gap-3.5 bg-background pl-[50px]">
                <span className={cn('min-w-6 text-[26px] font-semibold tabular-nums', numberColour[entry.colour])}>{entry.number}</span><span className="truncate text-[15px]">{entry.name}</span>
              </div>
              {lineup(entry, now).filter(programme => programme.end > from && programme.start < from + HOURS * 3600).map(programme => <Cell key={programme.id} programme={safe(programme)} from={from} now={now} channel={entry}
                selected={entry.id === channel.id && programme.id === item?.id} onSelect={() => setChosen({ channel: entry.id, item: programme.id })} onWatch={() => onWatch(entry.id)} />)}
              {!entry.items.length && !isOld ? <p className="absolute inset-y-0 left-[250px] flex items-center px-4 text-[13px] text-muted-foreground">{entry.pending ? 'Finding episodes…' : 'Nothing to play yet'}</p> : null}
            </div>)}
          </section>)}
        </div>
      </div>
      {note && !isOld ? <div className="px-[50px] pt-3">{note}</div> : null}
      {!channels.some(entry => entry.kind === 'own') ? <p className="px-[50px] pt-4 text-[13px] text-muted-foreground">Make a channel from any shows and films, and it appears here.</p> : null}
    </div>
  </div>
}

function describe(channel: Channel, item: Programme, isOn: boolean) {
  const line = programmeLine(item)
  const when = !isOn ? `On at ${clockTime(item.start, { period: true })}.` : channel.mode === 'waits' ? channel.position ? `${Math.max(1, Math.round((item.end - item.start - channel.position) / 60))} min left.` : '' : `On until ${clockTime(item.end)}.`
  return [item.video ? `${line}.` : item.media.description ?? `${line}.`, item.reason ? `${item.reason}.` : '', when].filter(Boolean).join(' ')
}

function Cell({ programme, channel, from, now, selected, onSelect, onWatch }: { programme: Programme; channel: Channel; from: number; now: number; selected: boolean; onSelect: () => void; onWatch: () => void }) {
  // A first click selects. Clicking what is already selected, or Enter, tunes in.
  const wasSelected = useRef(false)
  const on = programme.start <= now && programme.end > now
  // A waiting channel has no past: it begins at the line.
  const start = Math.max(from, channel.mode === 'waits' && on ? now : programme.start)
  const width = left(Math.min(from + HOURS * 3600, programme.end) - start) - 5
  if (width < 6) return null
  return <button type="button" data-cell data-start={programme.start} data-end={programme.end} aria-current={selected ? 'true' : undefined}
    aria-label={`${programme.media.name}, ${programmeLine(programme)}, ${on ? 'on now' : clockTime(programme.start, { period: true })}`}
    onPointerDown={() => { wasSelected.current = selected }} onKeyDown={() => { wasSelected.current = true }} onFocus={onSelect}
    onClick={() => { if (on && wasSelected.current) onWatch(); else onSelect() }}
    className={cn('absolute inset-y-0 overflow-hidden rounded-lg text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
      selected ? 'bg-foreground text-background' : on ? 'bg-foreground/14 hover:bg-foreground/20' : 'bg-foreground/5 hover:bg-foreground/10')} style={{ left: 250 + left(start - from), width }}>
    {width > 64 ? <span className="relative z-[11] block px-4 [contain:inline-size]"><span className="block truncate text-[15px] font-medium">{programme.media.name}</span><span className={cn('mt-0.5 block truncate text-[13px]', selected ? 'text-background/70' : on ? 'text-foreground/65' : 'text-muted-foreground')}>{programmeLine(programme)}</span></span> : null}
  </button>
}

function OnNow({ channels, isOld, note, onWatch, onEdit, onOpenMedia }: Handlers & { channels: Channel[]; isOld: boolean; note: ReactNode }) {
  const now = useNow(10)
  const { keep, swap } = useChannelActions(), { picture } = useSafeProgramme()
  const swapping = swap.isPending ? swap.variables.id : undefined
  return <div className="p-[22px]">
    <header className="mb-7 flex items-center justify-between"><h1 className="text-3xl font-semibold tracking-tight">On now</h1><Button variant="secondary" size="icon-lg" className="size-11 rounded-full" aria-label="New channel" onClick={() => onEdit()}><Plus aria-hidden="true" /></Button></header>
    {note ? <div className="-mt-3 mb-5">{note}</div> : null}
    <ul className="grid gap-5">
      {channels.map(channel => {
        const item = onNow(channel, now), next = nextAfter(channel, item, now)
        const progress = item ? Math.min(100, (now - item.start) / (item.end - item.start) * 100) : 0
        const status = channel.id === swapping ? 'Finding something else…' : !item ? isOld ? null : channel.pending ? 'Finding episodes…' : 'Nothing to play yet'
          : channel.mode === 'waits' ? [item.label, channel.position ? `${Math.max(1, Math.round((item.end - now) / 60))} min left` : 'ready when you are'].filter(Boolean).join(', ')
            : `Until ${clockTime(item.end)}${next ? `, then ${next.media.name}` : ''}`
        return <li key={channel.id} className="flex items-center gap-1">
          <button type="button" disabled={!item} onClick={() => onWatch(channel.id)} className="flex min-w-0 flex-1 items-center gap-3.5 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
            <span className="relative block aspect-[17/10] w-[36%] max-w-[180px] shrink-0 overflow-hidden rounded-xl">
              <Artwork {...item && picture(item)} className="size-full" />
              {item && (channel.mode === 'going' || channel.position) ? <span className="absolute inset-x-2 bottom-2 h-1 overflow-hidden rounded-full bg-white/45"><span className="block h-full bg-primary" style={{ width: `${progress}%` }} /></span> : null}
            </span>
            <span className="grid min-w-0 gap-1">
              <span className={cn('truncate text-[13px] font-medium', numberColour[channel.colour])}><span className="mr-1.5 tabular-nums">{channel.number}</span>{channel.name}</span>
              <span className="truncate text-base font-medium">{item?.media.name ?? 'Nothing on'}</span>
              {status ? <span className="line-clamp-2 text-[13px] text-muted-foreground">{status}</span> : null}
            </span>
          </button>
          <OptionsMenu label={`Options for ${channel.name}`} options={[
            ...(item ? [{ label: `Details of ${item.media.name}`, icon: Info, onSelect: () => onOpenMedia(toMedia(item.media), item.video) }] : []),
            ...(item && (channel.mode === 'going' || channel.position) ? [{ label: 'Start over', icon: RotateCcw, onSelect: () => onWatch(channel.id, true) }] : []),
            ...(channel.kind === 'own' ? [{ label: 'Edit channel', icon: Pencil, onSelect: () => onEdit(channel.id) }] : [
              ...(channel.forYou ? [{ label: 'Something else', icon: RefreshCw, disabled: swap.isPending, onSelect: () => swap.mutate(channel) }] : []),
              { label: 'Keep this channel', icon: Bookmark, disabled: keep.isPending, onSelect: () => keep.mutate(channel) },
            ]),
          ]} />
        </li>
      })}
    </ul>
  </div>
}
function nextAfter(channel: Channel, item: Programme | undefined, now: number) {
  return lineup(channel, now).find(entry => item ? entry.start >= item.end : entry.start > now)
}

function NoChannels({ ready, onReady, onNew }: { ready: boolean; onReady: () => void; onNew: () => void }) {
  const { update, isSaving } = useMadeForYou()
  return <div className="p-6"><EmptyState title="No channels yet" body={ready ? 'Install an addon with a catalog to get channels made for you, or make your own from any shows and films.' : 'Make a channel from any shows and films. Made for you channels are turned off for this profile.'}
    action={<div className="mt-2 flex flex-wrap justify-center gap-2.5"><Button onClick={onNew}><Plus aria-hidden="true" /> New channel</Button>{!ready ? <Button variant="secondary" disabled={isSaving} onClick={() => update({ channels: true }, { onSuccess: onReady })}>Turn on made for you channels</Button> : null}</div>} /></div>
}

function GuideSkeleton({ phone }: { phone: boolean }) {
  if (phone) return <div className="grid gap-5 p-[22px]" role="status" aria-label="Loading channels"><Skeleton className="mb-2 h-10 w-40" />{Array.from({ length: 5 }, (_, index) => <div key={index} className="flex items-center gap-3.5"><Skeleton className="aspect-[17/10] w-[36%] rounded-xl" /><div className="grid flex-1 gap-2"><Skeleton className="h-3 w-20" /><Skeleton className="h-4 w-3/4" /><Skeleton className="h-3 w-1/2" /></div></div>)}</div>
  return <div role="status" aria-label="Loading channels"><div className="grid h-[400px] content-start gap-5 px-[50px] pt-14"><Skeleton className="h-4 w-24" /><Skeleton className="h-14 w-[380px]" /><Skeleton className="h-4 w-[480px]" /><Skeleton className="h-11 w-40" /></div>
    <div className="grid gap-1.5 pt-9">{Array.from({ length: 4 }, (_, index) => <div key={index} className="flex gap-1.5 overflow-hidden pl-[50px]"><div className="grid w-[194px] shrink-0 content-center"><Skeleton className="h-6 w-32" /></div>{[3, 5, 4, 6].map((size, cell) => <Skeleton key={cell} className="h-[70px] shrink-0 rounded-lg" style={{ width: 60 * ((size + index * cell) % 5 + 3) }} />)}</div>)}</div></div>
}
