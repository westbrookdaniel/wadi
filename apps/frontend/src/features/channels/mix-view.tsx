import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ChevronDown, Pin, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/components/ui/toast-context'
import { Switch, ValueSelect } from '@/features/settings/controls'
import { useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'

import { MIX_TITLES, mixName, mixPhrase, ruleName } from '../../../shared/mix.js'
import { mixQuery, titleKey, wordsQuery, type ChannelTitle, type Mix, type MixAsk, type MixSource } from './channels'
import { RuleField } from './rule-field'
import { actionButton, Poster, PosterGrid, WhatPlays, type FrameProps } from './what-plays'

const LENGTHS = [['any', 'Any'], ['short', 'Up to 30 minutes'], ['hour', 'Up to an hour'], ['feature', 'Up to 1 h 40'], ['long', 'Over 2 hours']] as const
const RATINGS = [['0', 'Any'], ['6', '6 and up'], ['7', '7 and up'], ['8', '8 and up']] as const
const YEARS = [['', 'Any'], ...[2020, 2010, 2000, 1990, 1980, 1970].map(from => [`${from}-${from + 9}`, `${from}s`] as const), ['1900-1969', 'Before 1970']] as const
const TYPES = [['both', 'Both'], ['series', 'Shows'], ['movie', 'Films']] as const

/**
 * The rules of a mix, and the titles they find. Every change is made to the draft at once, like time slots;
 * nothing is saved until the channel is.
 */
export function MixView({ source, added, onChange, onAdd, onRemove, ...frame }: FrameProps & { source: MixSource; /** Already part of the channel. */ added: boolean; /** Safe to call after this page has closed, as Undo can. */ onChange: (list: string, change: (source: MixSource) => MixSource) => void; onAdd: () => void; onRemove: () => void }) {
  const { mix, list } = source, { toast } = useToast()
  const words = useQuery(wordsQuery()), phone = useMediaQuery('(max-width: 800px)')
  const [ask, setAsk] = useState<MixAsk | null>(() => source.titles ? null : { mix, keep: [] })
  const search = useQuery({ ...mixQuery(ask), placeholderData: keepPreviousData }), found = ask && !search.isPlaceholderData ? search.data : undefined
  useEffect(() => {
    if (!found || found.failed && !found.titles.length) return
    onChange(list, now => {
      // Something may have been pinned while these were being found.
      const missing = now.mix.pinned.filter(title => !found.titles.some(item => titleKey(item) === titleKey(title)))
      return { ...now, titles: [...missing, ...found.titles].slice(0, MIX_TITLES) }
    })
  }, [found, list, onChange])
  // While others are being found, the last ones stay where they are.
  const [last, setLast] = useState(source.titles)
  if (source.titles && source.titles !== last) setLast(source.titles)
  const failed = Boolean(ask && (search.error || found?.failed && !found.titles.length)), titles = source.titles ?? (failed ? [] : last ?? [])
  const looking = !failed && !source.titles, busy = looking || Boolean(found?.pending)

  /** Other rules ask for other titles. Only pinned ones are sure to stay. */
  const change = (part: Partial<Mix>) => { const next = { ...mix, past: [], ...part }; onChange(list, now => ({ ...now, name: mixName(next), mix: next, titles: undefined })); setAsk({ mix: next, keep: [] }) }
  const others = () => {
    const pinned = new Set(mix.pinned.map(titleKey)), shown = titles.map(titleKey).filter(key => !pinned.has(key)), next = { ...mix, past: [...mix.past.filter(key => !shown.includes(key)), ...shown].slice(-96) }
    onChange(list, now => ({ ...now, mix: next, titles: undefined })); setAsk({ mix: next, keep: titles.filter(title => pinned.has(titleKey(title))) })
  }
  const pin = (title: ChannelTitle) => { const has = mix.pinned.some(item => titleKey(item) === titleKey(title)); onChange(list, now => ({ ...now, mix: { ...mix, pinned: has ? mix.pinned.filter(item => titleKey(item) !== titleKey(title)) : [...mix.pinned, title] } })) }
  const remove = (title: ChannelTitle) => {
    const key = titleKey(title), at = titles.findIndex(item => titleKey(item) === key), wasPinned = mix.pinned.some(item => titleKey(item) === key)
    const next = { ...mix, pinned: mix.pinned.filter(item => titleKey(item) !== key), removed: [...mix.removed, key].slice(-300) }, keep = titles.filter(item => titleKey(item) !== key)
    onChange(list, now => ({ ...now, mix: next, titles: keep })); setAsk({ mix: next, keep })
    toast({ title: `Removed ${title.name}`, action: { label: 'Undo', onClick: () => {
      setAsk(null); onChange(list, now => {
        const rest = (now.titles ?? keep).filter(item => titleKey(item) !== key)
        const back = { ...now.mix, removed: now.mix.removed.filter(item => item !== key), pinned: wasPinned ? [...now.mix.pinned, title] : now.mix.pinned }
        return { ...now, mix: back, titles: [...rest.slice(0, at), title, ...rest.slice(at)].slice(0, MIX_TITLES) }
      })
    } } })
  }

  const set = [mix.exclude.length, mix.type !== 'both', mix.length !== 'any', mix.years, mix.rating, mix.seen !== 'leaveOut', !mix.fresh].filter(Boolean).length
  const phrase = mixPhrase({ ...mix, include: mix.include.filter(rule => rule.kind !== 'like') }), liked = mix.include.filter(rule => rule.kind === 'like').map(rule => ruleName(rule).slice(5))
  const plays = `Plays ${phrase || 'films and shows'}${mix.exclude.length ? `, never ${mix.exclude.map(rule => ruleName(rule).replace(/^(?:From|With) |^[A-Z](?=[a-z])/, (start: string) => start.toLowerCase())).join(' or ')}` : ''}.${liked.length ? ` Closest to ${liked.join(' and ')} first.` : ''}`
  const settings = <>
    <div className="mb-6"><RuleField label="Leave out" placeholder="Genre, country, person, year…" rules={mix.exclude} words={words.data} titles={false} onChange={exclude => change({ exclude })} /></div>
    <div role="radiogroup" aria-label="Shows or films" className="mb-3 grid grid-cols-3 gap-1 rounded-xl bg-foreground/5 p-1">{TYPES.map(([value, label]) => <label key={value} className={cn('grid h-11 cursor-pointer place-items-center rounded-lg text-sm has-focus-visible:outline-2 has-focus-visible:outline-ring', mix.type === value ? 'bg-foreground/15 font-medium' : 'text-muted-foreground hover:text-foreground')}><input type="radio" name="mix-type" className="sr-only" checked={mix.type === value} onChange={() => change({ type: value })} />{label}</label>)}</div>
    <Line label="Length"><ValueSelect label="Length" value={mix.length} options={LENGTHS} onChange={length => change({ length: length as Mix['length'] })} /></Line>
    <Line label="Years"><ValueSelect label="Years" value={mix.years ? `${mix.years.from}-${mix.years.to}` : ''} options={YEARS} onChange={value => { const [from, to] = value.split('-').map(Number); change({ years: value ? { from, to } : null }) }} /></Line>
    <Line label="Rating"><ValueSelect label="Rating" value={String(mix.rating)} options={RATINGS} onChange={rating => change({ rating: Number(rating) })} /></Line>
    <Line label="Films I’ve seen"><ValueSelect label="Films I’ve seen" value={mix.seen} options={[['leaveOut', 'Leave out'], ['include', 'Keep in']]} onChange={seen => change({ seen: seen as Mix['seen'] })} /></Line>
    <Line label="Add new ones each week"><Switch label="Add new ones each week" checked={mix.fresh} onChange={fresh => onChange(list, now => ({ ...now, mix: { ...now.mix, fresh } }))} /></Line>
  </>
  const few = !busy && !failed && titles.length < MIX_TITLES / 2, rules = mix.include.length || set
  const grid = useRef<HTMLUListElement>(null)
  const [open, setOpen] = useState<string>()
  return <WhatPlays {...frame} side={<>
    <div className="mb-6 max-[800px]:mb-3"><RuleField label="Include" hint={mix.include.length ? plays : 'Two of a kind, like Comedy and Sci-fi: either will do. Different kinds, like Comedy and 1990s: both have to fit.'} placeholder="Genre, country, person, year…" rules={mix.include} words={words.data} onChange={include => change({ include })} /></div>
    {/* The same settings behind one line on a phone, where the titles matter more. */}
    {!phone ? settings : <details className="group"><summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 text-[15px] focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">Leave out, length, years, rating<span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">{set ? `${set} set` : ''}<ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" /></span></summary><div className="pt-2">{settings}</div></details>}
    {added ? <Button type="button" variant="ghost" className="mt-3 -ml-4 h-11 self-start text-destructive hover:text-destructive" onClick={onRemove}>Remove from channel</Button> : null}
  </>} action={<Button type="button" className={actionButton} disabled={!added && !source.titles?.length} onClick={added ? frame.onBack : onAdd}>{added ? 'Done' : 'Add this mix'}</Button>}>
    <header className="mb-[22px] flex flex-wrap items-end justify-between gap-3 max-[800px]:mb-3">
      <div role="status"><h2 className="text-2xl font-semibold tracking-tight max-[800px]:text-lg">{looking ? 'Finding titles…' : failed ? 'No titles yet' : titles.length ? `${few ? 'Only ' : ''}${titles.length} title${titles.length === 1 ? '' : 's'}${few ? ' fit' : ''}` : 'Nothing fits'}</h2>
        <p className="mt-0.5 text-[15px] text-muted-foreground max-[800px]:text-[13px]">{failed ? 'Your addons did not answer.' : looking ? 'Looking through your addons.' : few ? rules ? 'Try removing a rule.' : 'Your addons have little to choose from.' : busy ? 'Finding more…' : 'Best matches first'}</p></div>
      {failed ? <Button type="button" variant="secondary" className="h-11" onClick={() => void search.refetch()}>Try again</Button>
        : <Button type="button" variant="secondary" className="h-11 rounded-xl" disabled={busy || titles.length < 2 || Boolean(found && found.total <= titles.length)} onClick={others}>Show me others</Button>}
    </header>
    {looking && !titles.length ? <PosterGrid aria-hidden="true">{Array.from({ length: 12 }, (_, index) => <li key={index}><Skeleton className="aspect-[2/3] rounded-xl" /><Skeleton className="mt-2.5 h-3.5 w-3/4" /></li>)}</PosterGrid>
      : <PosterGrid ref={grid} busy={looking}>{titles.map((title, index) => {
        const key = titleKey(title), pinned = mix.pinned.some(item => titleKey(item) === key)
        // Shown on hover and focus, or after a tap where there is no hover.
        const quiet = open !== key && 'opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100 pointer-coarse:pointer-events-none pointer-coarse:focus-visible:pointer-events-auto'
        const round = 'grid size-[34px] place-items-center rounded-full pointer-coarse:size-9'
        const press = 'grid place-items-center rounded-full p-0.5 transition-opacity focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:size-11'
        return <li key={key} className="group relative min-w-0">
          <div onClick={() => setOpen(open === key ? undefined : key)}><Poster title={title} /></div>
          <div className="absolute top-1 right-1 flex pointer-coarse:top-0 pointer-coarse:right-0 pointer-coarse:flex-col">
            <button type="button" aria-label={`Pin ${title.name}`} title={pinned ? 'Pinned. Always on' : 'Always have it on'} aria-pressed={pinned} disabled={looking} onClick={() => pin(title)} className={cn(press, !pinned && quiet)}><span className={cn(round, pinned ? 'bg-primary text-primary-foreground' : 'bg-black/75 text-white')}><Pin className="size-4" aria-hidden="true" /></span></button>
            <button type="button" aria-label={`Remove ${title.name}`} title="Remove for good" disabled={looking} onClick={() => { remove(title); requestAnimationFrame(() => (grid.current?.children[Math.min(index, titles.length - 2)]?.querySelector('button:last-of-type') as HTMLElement | null)?.focus({ preventScroll: true })) }} className={cn(press, quiet)}><span className={cn(round, 'bg-black/75 text-white')}><X className="size-4" aria-hidden="true" /></span></button>
          </div>
        </li>
      })}</PosterGrid>}
  </WhatPlays>
}
const Line = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="flex min-h-11 items-center justify-between gap-4 text-[15px]"><span>{label}</span>{children}</div>
