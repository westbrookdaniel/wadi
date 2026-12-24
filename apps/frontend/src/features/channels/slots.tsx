import { ArrowLeft, Check, List, Plus, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'

import { Artwork } from '@/components/artwork'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogTitle, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { SettingsSelect } from '@/components/ui/settings-select'
import { useMediaQuery } from '@/hooks/use-media-query'
import { pageZoom } from '@/lib/look'
import { cn } from '@/lib/utils'

import { AddTitles } from './add-titles'
import { clockTime, localTimeZone, numberColour, sourceKey, type ChannelInput, type ChannelTitle, type Preview, type Slot } from './channels'
import { orders } from './order-options'
import type { AddView } from './what-plays'

const HOUR_HEIGHT = 110, MAX_SLOTS = 20, SLOT_TITLES = 10
const minutesOf = (start: string) => Number(start.slice(0, 2)) * 60 + Number(start.slice(3))
const timeOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
// 5 January 1970 was a Monday, so these name the days and hours in the viewer's own language.
const dayName = (day: number, weekday: 'short' | 'long' | 'narrow') => new Intl.DateTimeFormat(undefined, { weekday, timeZone: 'UTC' }).format((4 + day) * 86400000)
const hourName = (hour: number) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', timeZone: 'UTC' }).format(hour * 3600000).toLowerCase()
const days = [0, 1, 2, 3, 4, 5, 6]
const todayIn = (timeZone: string) => (new Date(new Date().toLocaleString('en-US', { timeZone })).getDay() + 6) % 7
const titleOf = (slot: Slot) => slot.sources.length ? slot.sources.length === 1 ? slot.sources[0].name : `${slot.sources[0].name} and ${slot.sources.length - 1} more` : 'Choose shows'
const artOf = (slot: Slot) => slot.sources.find((source): source is ChannelTitle => !('list' in source) && Boolean(source.background || source.poster))

/** The week, with the slots that interrupt the usual mix. Nothing is saved until the channel is. */
export function SlotsView({ draft, preview, add, onAdd, onChange, onBack }: { draft: ChannelInput; preview?: Preview; /** Choosing shows for a slot, on a page over this one. */ add?: AddView; onAdd: (view?: AddView, replace?: boolean) => void; onChange: (slots: Slot[]) => void; onBack: () => void }) {
  const [openId, setOpenId] = useState<string | null>(null)
  // A slot joins the channel once it has something to play.
  const [fresh, setFresh] = useState<Slot | null>(null)
  const sheet = useMediaQuery('(max-width: 1100px)')
  const scroller = useRef<HTMLDivElement>(null)
  const slots = fresh ? [...draft.slots, fresh] : draft.slots
  const open = slots.find(slot => slot.id === openId), adding = Boolean(add && open)
  // On arrival, and back from choosing shows, start at the slot in question.
  useLayoutEffect(() => { if (scroller.current) scroller.current.scrollTop = Math.max(0, open ? minutesOf(open.start) / 60 : Math.min(18, ...draft.slots.map(slot => minutesOf(slot.start) / 60))) * HOUR_HEIGHT - 12 }, [adding]) // eslint-disable-line react-hooks/exhaustive-deps
  // What the panel shows while it slides away.
  const [last, setLast] = useState(open)
  if (open && open !== last) setLast(open)
  const shown = open ?? last
  const today = todayIn(draft.timeZone)
  const change = (slot: Slot) => {
    if (fresh?.id === slot.id) { if (slot.sources.length) { onChange([...draft.slots, slot]); setFresh(null) } else setFresh(slot) }
    else if (slot.sources.length) onChange(draft.slots.map(item => item.id === slot.id ? slot : item))
  }
  // Focus comes back to where shows were asked for.
  const [picked, setPicked] = useState(false)
  const pick = () => { setPicked(true); onAdd('titles') }
  const addSlot = (day: number, start: string) => {
    const slot: Slot = { id: crypto.randomUUID(), sources: [], days: [day], start, count: 2, order: 'upTo' }
    setFresh(slot); setOpenId(slot.id); pick()
  }
  const close = () => { setOpenId(null); setFresh(null) }
  const times = (slot: Slot) => preview?.slots.find(item => item.id === slot.id)?.times ?? []
  const minutesLong = (slot: Slot) => { const [first] = times(slot); return first ? (first.end - first.start) / 60 : slot.count * 45 }
  const full = draft.slots.length >= MAX_SLOTS
  if (add && open) return <AddTitles tab={add === 'mix' ? 'titles' : add} tabs={['titles', 'lists']} heading="Time slot" onTab={view => onAdd(view, true)} onBack={() => onAdd()} chosen={open.sources} full={open.sources.length >= SLOT_TITLES} limit={SLOT_TITLES} onToggle={source => {
    const has = open.sources.some(item => sourceKey(item) === sourceKey(source))
    change({ ...open, sources: has ? open.sources.filter(item => sourceKey(item) !== sourceKey(source)) : [...open.sources, source] })
  }} />
  return <div className={cn('grid h-svh max-[800px]:h-[calc(100svh-72px)]', open && 'grid-cols-[minmax(0,1fr)_450px] max-[1100px]:grid-cols-1')}>
    <div className="grid min-h-0 min-w-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] px-9 pt-8 max-[800px]:px-4 max-[800px]:pt-5">
      <header className="mb-6 flex items-center gap-5">
        <Button type="button" variant="secondary" size="icon-lg" className="size-[52px] rounded-full max-[800px]:size-11" aria-label="Back to the channel" onClick={onBack}><ArrowLeft aria-hidden="true" /></Button>
        <h1 className="flex min-w-0 flex-1 gap-3 text-[32px] font-semibold tracking-tight max-[800px]:text-2xl"><span className={cn('tabular-nums', numberColour[draft.colour])}>{draft.number || ''}</span><span className="truncate">{draft.name || 'New channel'}</span></h1>
        <Button type="button" variant="secondary" disabled={full} onClick={() => addSlot(today, '20:30')}><Plus aria-hidden="true" /> Add slot</Button>
      </header>
      <div ref={scroller} className="min-h-0 overflow-auto overscroll-contain">
        <div className="relative min-w-[760px]">
          <div className="sticky top-0 z-20 grid grid-cols-[66px_repeat(7,minmax(0,1fr))] gap-1.5 bg-background pb-2.5 text-[15px]"><span />{days.map(day => <span key={day} className={cn('pl-1.5', day === today && 'font-medium text-primary-text')}>{dayName(day, 'short')}</span>)}</div>
          <div className="grid grid-cols-[66px_repeat(7,minmax(0,1fr))] gap-1.5" style={{ height: 24 * HOUR_HEIGHT }}>
            <div className="relative text-[13px] text-muted-foreground" aria-hidden="true">{Array.from({ length: 24 }, (_, hour) => <span key={hour} className="absolute" style={{ top: hour * HOUR_HEIGHT + 2 }}>{hourName(hour)}</span>)}</div>
            {days.map(day => <div key={day} role="group" aria-label={dayName(day, 'long')} className="relative overflow-hidden rounded-xl bg-foreground/[0.035]" style={{ backgroundImage: 'linear-gradient(var(--border) 1px, transparent 1px)', backgroundSize: `100% ${HOUR_HEIGHT}px` }}
              onClick={event => { if (event.target === event.currentTarget && !full) addSlot(day, timeOf(Math.min(1410, Math.floor((event.clientY - event.currentTarget.getBoundingClientRect().top) / pageZoom() / HOUR_HEIGHT * 2) * 30))) }}>
              {slots.filter(slot => slot.days.includes(day)).map(slot => <button key={slot.id} type="button" onClick={() => { setFresh(current => current?.id === slot.id ? current : null); setOpenId(slot.id) }} aria-current={slot.id === openId ? 'true' : undefined}
                aria-label={`${titleOf(slot)}, ${dayName(day, 'long')} at ${slot.start}`} className={cn('absolute inset-x-0 flex flex-col overflow-hidden rounded-xl bg-secondary text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring', slot.id === openId && 'after:pointer-events-none after:absolute after:inset-0 after:rounded-xl after:ring-2 after:ring-primary after:ring-inset')}
                style={{ top: minutesOf(slot.start) / 60 * HOUR_HEIGHT, height: Math.max(48, minutesLong(slot) / 60 * HOUR_HEIGHT) }}>
                {minutesLong(slot) >= 45 && artOf(slot) ? <Artwork src={artOf(slot)?.background} fallback={artOf(slot)?.poster} className="h-[min(38%,64px)] w-full shrink-0" /> : null}
                <span className="block px-3 pt-2 text-sm font-medium"><span className="line-clamp-2">{titleOf(slot)}</span><span className="mt-0.5 block truncate text-[13px] font-normal text-muted-foreground">{slot.sources.some(source => 'list' in source) ? 'From a list' : playsText(slot)}</span></span>
              </button>)}
            </div>)}
          </div>
        </div>
      </div>
      {!slots.length ? <p className="pointer-events-none sticky bottom-0 -mt-16 py-5 text-center text-sm text-muted-foreground">Choose a time in the week to put something on then. The rest plays the usual mix.</p> : null}
    </div>
    {shown ? <SlotPanel key={shown.id} sheet={sheet} open={Boolean(open)} slot={shown} timeZone={draft.timeZone} times={times(shown)} settled={preview?.pending === 0 && preview.slots.some(item => item.id === shown.id)} picked={picked} onChange={change} onPick={pick} onClose={() => { setPicked(false); close() }} onHide={() => { setPicked(false); setOpenId(null) }} onRemove={() => { if (fresh?.id !== shown.id) onChange(draft.slots.filter(slot => slot.id !== shown.id)); close() }} /> : null}
  </div>
}

const playsText = (slot: Slot) => slot.sources.length && slot.sources.every(source => !('list' in source) && source.type === 'movie') ? `${slot.count} film${slot.count === 1 ? '' : 's'}` : `${slot.count} episode${slot.count === 1 ? '' : 's'}`

function SlotPanel({ sheet, open, slot, timeZone, times, settled, picked, onChange, onPick, onClose, onHide, onRemove }: { sheet: boolean; open: boolean; slot: Slot; timeZone: string; times: Preview['slots'][number]['times']; settled: boolean; picked: boolean; onChange: (slot: Slot) => void; onPick: () => void; onClose: () => void;
  /** Put away with a swipe or a press outside, which keeps a slot that has no shows yet. */
  onHide: () => void; onRemove: () => void }) {
  const [next] = times
  const unit = playsText(slot).split(' ')[1].replace(/s$/, '')
  const contents = <>
    <header className="flex items-center justify-between">{sheet ? <DialogTitle className="text-xl">Time slot</DialogTitle> : <h2 className="text-xl font-medium">Time slot</h2>}<Button type="button" variant="ghost" size="icon-lg" aria-label={slot.sources.length ? 'Close' : 'Close without adding'} onClick={onClose}><X aria-hidden="true" /></Button></header>
    <div className="flex items-center gap-[18px]">
      {artOf(slot) || !slot.sources.some(source => 'list' in source) ? <Artwork src={artOf(slot)?.background} fallback={artOf(slot)?.poster} className="h-[74px] w-[130px] shrink-0 rounded-lg" /> : <span className="grid h-[74px] w-[130px] shrink-0 place-items-center rounded-lg bg-foreground/5 text-muted-foreground"><List className="size-6" aria-hidden="true" /></span>}
      <div className="min-w-0"><p className="line-clamp-2 text-lg font-medium">{titleOf(slot)}</p><button type="button" autoFocus={picked} onClick={onPick} className="mt-1 rounded text-left text-[15px] text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring">Change or add shows</button></div>
    </div>
    <fieldset><legend className="mb-3 text-[17px] font-medium">Days</legend><div className="grid grid-cols-7 gap-1.5">{days.map(day => { const on = slot.days.includes(day); return <button key={day} type="button" aria-label={dayName(day, 'long')} aria-pressed={on} disabled={on && slot.days.length === 1} onClick={() => onChange({ ...slot, days: on ? slot.days.filter(item => item !== day) : [...slot.days, day].sort((a, b) => a - b) })} className={cn('h-[50px] rounded-lg text-[15px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring', on ? 'bg-foreground text-background' : 'bg-foreground/5 text-muted-foreground hover:bg-foreground/10')}>{dayName(day, 'narrow')}</button> })}</div></fieldset>
    <div className="grid grid-cols-2 gap-3">
      <label className="grid gap-3 text-[17px] font-medium">Starts<input type="time" required value={slot.start} onChange={event => { if (/^\d\d:\d\d/.test(event.target.value)) onChange({ ...slot, start: event.target.value.slice(0, 5) }) }} className="h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm font-normal text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30" /></label>
      <label className="grid gap-3 text-[17px] font-medium">Plays<SettingsSelect aria-label="Plays" value={String(slot.count)} onValueChange={value => onChange({ ...slot, count: Number(value) })} className="font-normal [&_select]:h-11">{Array.from({ length: 12 }, (_, index) => <option key={index} value={index + 1}>{index + 1} {unit}{index ? 's' : ''}</option>)}</SettingsSelect></label>
    </div>
    <fieldset><legend className="mb-2 text-[17px] font-medium">Episode order</legend><div className="grid gap-1">{orders.map(({ value, label, icon: Icon }) => <label key={value} className={cn('flex h-[56px] cursor-pointer items-center gap-4 rounded-lg px-4 text-[15px] has-focus-visible:outline-2 has-focus-visible:outline-ring', slot.order === value ? 'bg-foreground/10 font-medium' : 'hover:bg-foreground/5')}><input type="radio" name="slot-order" className="sr-only" checked={slot.order === value} onChange={() => onChange({ ...slot, order: value })} /><Icon className="size-[18px] text-muted-foreground" aria-hidden="true" /><span className="flex-1">{label}</span>{slot.order === value ? <Check className="size-[18px] text-primary-text" aria-hidden="true" /> : null}</label>)}</div></fieldset>
    {slot.sources.length ? <p role="status" className="rounded-lg bg-foreground/5 px-[18px] py-4 text-[15px] leading-6 text-foreground/80">{next ? summary(next, timeZone) : settled ? 'Nothing here to play yet. Change or add shows.' : 'Working out what plays…'}</p> : <p className="text-sm text-muted-foreground">Choose what plays to add this slot.</p>}
    {timeZone !== localTimeZone() ? <p className="-mt-4 text-xs text-muted-foreground">Times are for {timeZone.replaceAll('_', ' ')}.</p> : null}
    <Button type="button" variant="ghost" className="mt-auto -ml-4 justify-self-start self-start text-destructive hover:text-destructive" onClick={onRemove}>Remove slot</Button>
  </>
  if (sheet) return <Dialog open={open} onOpenChange={onHide}><ReturnFocusDialogContent sheet className="max-h-[85svh] grid-cols-1 gap-8"><DialogDescription className="sr-only">When this slot is on, and what it plays.</DialogDescription>{contents}</ReturnFocusDialogContent></Dialog>
  return open ? <aside aria-label="Time slot" className="flex min-h-0 flex-col gap-8 overflow-y-auto border-l border-border bg-card px-[30px] py-[38px]">{contents}</aside> : null
}

function summary({ at, start, end, labels }: Preview['slots'][number]['times'][number], timeZone: string) {
  const day = new Intl.DateTimeFormat(undefined, { weekday: 'long', timeZone }).format(at * 1000)
  const season = /^S(\d+) /.exec(labels[0])?.[1]
  // "S1 E3 and E4" reads better than naming the season each time.
  const short = labels.map((label, index) => index && season && label.startsWith(`S${season} `) ? label.slice(season.length + 2) : label)
  const list = short.length > 3 ? `${short[0]} and ${short.length - 1} more` : [short.slice(0, -1).join(', '), short.at(-1)].filter(Boolean).join(' and ')
  const late = start - at > 120 ? ` It starts at about ${clockTime(start, { timeZone })}, after what is on before it.` : ''
  return `${day} plays ${list}, ending about ${clockTime(end, { timeZone })}.${late} Then the usual mix comes back.`
}
