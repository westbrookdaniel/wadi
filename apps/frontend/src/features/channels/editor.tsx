import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ChevronRight, CirclePause, Clock, Film, List, Plus, Shuffle, Sparkles } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { Artwork } from '@/components/artwork'
import { ErrorState } from '@/components/status'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { discardThen, useUnsaved } from '@/lib/unsaved'
import { cn } from '@/lib/utils'

import { AddTitles } from './add-titles'
import { sameChannel, sameMix } from './changes'
import { channelKeys, channelQuery, clockTime, deleteChannel, guideQuery, isMix, localTimeZone, mixNote, mixQuery, newMixSource, previewQuery, programmeLine, refreshGuide, saveChannel, sourceKey, tileColour, updateGuide, type ChannelConfig, type ChannelInput, type ChannelTitle, type Colour, type Guide, type MixSource, type Preview, type Source } from './channels'
import { useSafeProgramme } from './use-safe-programme'
import { MixSuggestion } from './mix-suggestion'
import { MixView } from './mix-view'
import { orders } from './order-options'
import { SlotsView } from './slots'
import type { AddView } from './what-plays'

const MAX_TITLES = 50, MAX_MIXES = 4
const colours: Colour[] = ['amber', 'green', 'blue', 'coral', 'violet', 'pink', 'teal']

/** Time slots and adding things are pages of their own over the same draft. */
export type EditorView = { slots?: boolean; add?: AddView }
/** A title a new channel is made from. */
export type Like = Pick<ChannelTitle, 'type' | 'id' | 'name'>
type Props = EditorView & { onView: (view: EditorView, replace?: boolean) => void; onDone: () => void }
const ways: Array<{ view: AddView; label: string; hint: string; icon: typeof List }> = [
  { view: 'mix', label: 'Make a mix', hint: 'Say what you like and Wadi picks', icon: Sparkles },
  { view: 'lists', label: 'Add a list', hint: 'Everything on one of your watchlists', icon: List },
  { view: 'titles', label: 'Add titles', hint: 'Choose shows and films one by one', icon: Film },
]
/** Titles in a channel so far. What a watchlist holds is only known later. */
const countTitles = (sources: Source[]) => sources.reduce((count, source) => count + (isMix(source) ? source.titles?.length ?? 0 : 1), 0)
export function ChannelEditor({ id, like, ...props }: Props & { id?: string; like?: Like }) {
  const guide = useQuery(guideQuery())
  const channel = useQuery({ ...channelQuery(id ?? ''), enabled: Boolean(id) })
  // What the draft began from. Anything loaded after that must not touch the draft.
  const [initial, setInitial] = useState<ChannelInput>()
  if (!initial && channel.data) { const { name, number, colour, sources, order, mode, timeZone, slots } = channel.data; setInitial({ name, number, colour, sources, order, mode, timeZone, slots }) }
  if (!initial && !id && !guide.isLoading) setInitial(blank(guide.data, like))
  if (initial) return <EditorForm id={id} initial={initial} {...props} />
  if (channel.error) return <div className="p-6"><ErrorState error={channel.error} onRetry={() => void channel.refetch()} /></div>
  return <div role="status" aria-label="Loading channel" className="grid gap-6 p-[50px] max-[800px]:p-[22px]"><Skeleton className="h-24 w-72" /><Skeleton className="h-40 w-full max-w-[780px]" /><Skeleton className="h-14 w-full max-w-[780px]" /></div>
}

function blank(guide?: Guide, like?: Like): ChannelInput {
  const channels = guide?.channels ?? [], taken = new Set(channels.map(item => item.number))
  // Leave the low numbers to the made for you channels.
  let number = Math.max(0, ...channels.filter(item => item.kind === 'ready').map(item => item.number)) + 1
  while (taken.has(number)) number++
  const used = channels.map(item => item.colour), sources = like ? [newMixSource({ include: [{ kind: 'like', ...like }] })] : []
  return { name: like ? `Like ${like.name}`.slice(0, 40).trim() : '', number, colour: [...colours].sort((a, b) => used.filter(item => item === a).length - used.filter(item => item === b).length)[0], sources, order: 'shuffle', mode: 'going', timeZone: localTimeZone(), slots: [] }
}

function EditorForm({ id, initial, slots, add, onView, onDone }: Props & { id?: string; initial: ChannelInput }) {
  const client = useQueryClient()
  const { safe, picture } = useSafeProgramme()
  const [draft, setDraft] = useState(initial)
  const [numberText, setNumberText] = useState(String(initial.number))
  const [seed, setSeed] = useState<string>(() => crypto.randomUUID())
  const [reshuffled, setReshuffled] = useState(!id)
  // The mix being made or changed. One that was not added yet is still there on the way back to it.
  const [unfinished, setUnfinished] = useState(() => newMixSource())
  // The mix last taken out of the channel. It waits there too, but nobody would miss it.
  const [removed, setRemoved] = useState<MixSource>()
  // The one its page is about, until something else is opened: also just after it was added or removed.
  const [editing, setEditing] = useState<string>()
  // Where focus goes when a page over this one closes.
  const [left, setLeft] = useState<string>()
  const [open, setOpen] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const change = (part: Partial<ChannelInput>) => setDraft(current => ({ ...current, ...part }))
  const { sources, order, mode, timeZone, slots: slotList } = draft
  const config = useDebouncedValue(JSON.stringify({ sources, order, mode, timeZone, slots: slotList } satisfies ChannelConfig))
  const preview = useQuery({ ...previewQuery(JSON.parse(config) as ChannelConfig, seed, id), placeholderData: keepPreviousData })
  const shown = sources.length ? preview.data : undefined
  const save = useMutation({
    mutationFn: () => saveChannel({ ...draft, name: draft.name.trim(), seed: reshuffled ? seed : undefined }, id),
    onSuccess: channel => { updateGuide(client, channel); client.removeQueries({ queryKey: channelKeys.detail(channel.id) }) },
  })
  const remove = useMutation({ mutationFn: () => deleteChannel(id ?? ''), onSuccess: () => {
    client.setQueryData<Guide>(channelKeys.guide, guide => guide && { ...guide, channels: guide.channels.filter(item => item.id !== id) }); void refreshGuide(client)
  } })
  const begun = ![newMixSource(), removed].some(mix => mix && sameMix(mix, unfinished))
  useUnsaved(!save.isSuccess && !remove.isSuccess && (begun || Boolean(id) && reshuffled || !sameChannel(draft, initial)))
  const toggle = (source: Source) => setDraft(current => ({ ...current, sources: current.sources.some(item => sourceKey(item) === sourceKey(source)) ? current.sources.filter(item => sourceKey(item) !== sourceKey(source)) : [...current.sources, source].slice(0, MAX_TITLES) }))
  const full = countTitles(draft.sources) >= MAX_TITLES
  const changeMix = useCallback((list: string, next: (source: MixSource) => MixSource) => {
    setDraft(current => ({ ...current, sources: current.sources.map(source => isMix(source) && source.list === list ? next(source) : source) })); setUnfinished(current => current.list === list ? next(current) : current)
  }, [])
  const visit = (view: EditorView, from: string, mix?: MixSource) => { if (editing === unfinished.list) setUnfinished(newMixSource()); setEditing(mix?.list); setLeft(from); onView(view) }
  const ready = draft.name.trim() && draft.sources.length && Number.isInteger(draft.number) && draft.number >= 1 && draft.number <= 999

  if (slots) return <SlotsView draft={draft} preview={shown} add={add} onAdd={(view, replace) => onView({ slots: true, add: view }, replace)} onChange={next => change({ slots: next })} onBack={() => onView({})} />
  const mixes = draft.sources.filter(isMix), mix = mixes.find(source => source.list === editing), another = Boolean(mix) || mixes.length < MAX_MIXES
  const frame = { tabs: another ? undefined : ['lists', 'titles'] satisfies AddView[], onTab: (view: AddView) => onView({ add: view }, true), onBack: () => onView({}) }
  if (add === 'mix' && another) {
    return <MixView key={mix?.list ?? unfinished.list} {...frame} tab="mix" source={mix ?? unfinished} added={Boolean(mix)}
      onChange={changeMix}
      onAdd={() => { toggle(unfinished); setEditing(unfinished.list); setLeft(sourceKey(unfinished)); onView({}) }} onRemove={() => { if (mix) { toggle(mix); setUnfinished(mix); setRemoved(mix) } setLeft('add'); onView({}) }} />
  }
  if (add) return <AddTitles {...frame} tab={add === 'mix' ? 'titles' : add} chosen={draft.sources} onToggle={toggle} full={full} limit={MAX_TITLES} />
  const detail = draft.sources.find(source => sourceKey(source) === open)
  return <form className="grid min-h-svh grid-cols-[minmax(0,1fr)_minmax(320px,600px)] max-[1100px]:grid-cols-1" onSubmit={event => { event.preventDefault(); if (ready && !save.isPending) save.mutate(undefined, { onSuccess: onDone }) }}>
    <div className="px-[60px] py-[50px] max-[800px]:px-[22px] max-[800px]:py-[22px]"><div className="max-w-[800px]">
      <header className="flex items-start gap-6 max-[800px]:gap-4">
        <Button type="button" variant="ghost" size="icon-lg" aria-label="Back to the guide" onClick={() => discardThen(onDone)} className="mt-1 -ml-3 rounded-full"><ArrowLeft aria-hidden="true" /></Button>
        <span aria-hidden="true" className={cn('grid size-[94px] shrink-0 place-items-center overflow-hidden rounded-2xl text-5xl font-semibold text-black/80 tabular-nums max-[800px]:size-[68px] max-[800px]:text-3xl', numberText.length > 2 && 'text-3xl max-[800px]:text-2xl', tileColour[draft.colour])}>{numberText}</span>
        <div className="min-w-0 flex-1">
          <input aria-label="Channel name" placeholder="Channel name" maxLength={40} autoFocus={!id && !left} value={draft.name} onChange={event => change({ name: event.target.value })} className="w-full min-w-0 rounded-md bg-transparent !text-[44px] !leading-[1.15] !font-semibold !tracking-tight max-[800px]:!text-[28px] outline-none placeholder:text-muted-foreground/60 focus-visible:underline focus-visible:decoration-ring focus-visible:decoration-2 focus-visible:underline-offset-8" />
          <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm text-muted-foreground">
            <label className="flex items-center gap-2">Channel <input inputMode="numeric" aria-label="Channel number" maxLength={3} value={numberText} onChange={event => { const value = event.target.value.replace(/\D/g, ''); setNumberText(value); change({ number: Number(value) }) }} className="h-8 w-14 rounded-md border border-input bg-background px-2 text-center text-foreground tabular-nums outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30" /></label>
            <div role="radiogroup" aria-label="Colour" className="flex flex-wrap gap-0.5 max-[800px]:grid max-[800px]:w-full max-[800px]:max-w-[210px] max-[800px]:grid-cols-7 max-[800px]:gap-0 max-[350px]:grid-cols-4">{colours.map(colour => <label key={colour} className="grid size-8 max-[800px]:w-auto cursor-pointer place-items-center rounded-full has-focus-visible:outline-2 has-focus-visible:outline-ring"><input type="radio" name="colour" className="sr-only" aria-label={colour} checked={draft.colour === colour} onChange={() => change({ colour })} /><span className={cn('size-4 rounded-full', tileColour[colour], draft.colour === colour && 'ring-2 ring-foreground ring-offset-2 ring-offset-background')} /></label>)}</div>
          </div>
        </div>
      </header>

      <h2 className="mt-11 mb-3 text-[17px] font-medium">What plays</h2>
      {!draft.sources.length ? <>
        <MixSuggestion name={draft.name} onUse={source => { toggle(source); setLeft(sourceKey(source)) }} />
        <ul className="grid grid-cols-3 gap-3.5 max-[800px]:grid-cols-1 max-[800px]:gap-0">{ways.map(({ view, label, hint, icon: Icon }) => <li key={view}><button type="button" autoFocus={left === view || left === 'add' && view === 'mix'} onClick={() => visit({ add: view }, view)} className="h-full w-full rounded-2xl bg-foreground/5 p-5 text-left hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-[800px]:flex max-[800px]:min-h-12 max-[800px]:items-center max-[800px]:gap-3.5 max-[800px]:bg-transparent max-[800px]:px-1 max-[800px]:py-2">
          <Icon className="mb-4 size-6 text-muted-foreground max-[800px]:mb-0 max-[800px]:size-5" aria-hidden="true" /><span className="block text-[15px] font-medium">{label}</span><span className="mt-0.5 block text-[13px] text-muted-foreground max-[800px]:hidden">{hint}</span></button></li>)}</ul>
      </> : <ul className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-4 max-[800px]:grid-cols-2">
        {draft.sources.map(source => { const key = sourceKey(source); return <li key={key} className="min-w-0"><button type="button" autoFocus={left === key} onClick={() => isMix(source) ? visit({ add: 'mix' }, key, source) : setOpen(key)} className="group w-full rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
          {isMix(source) ? <span aria-hidden="true" className="grid aspect-[7/4] auto-cols-fr grid-flow-col overflow-hidden rounded-lg bg-foreground/5">{source.titles?.length ? source.titles.slice(0, 4).map(title => <Artwork key={sourceKey(title)} src={title.poster} fallback={title.background} />) : <span className="grid place-items-center text-muted-foreground"><Sparkles className="size-7" aria-hidden="true" /></span>}</span>
            : 'list' in source ? <span className="grid aspect-[7/4] place-items-center rounded-lg bg-foreground/5 text-muted-foreground group-hover:bg-foreground/10"><List className="size-7" aria-hidden="true" /></span> : <Artwork src={source.background} fallback={source.poster} className="aspect-[7/4] rounded-lg" />}
          <span className="mt-2.5 block truncate text-[15px] font-medium">{source.name}</span><span className="mt-0.5 block text-[13px] text-muted-foreground">{isMix(source) ? <MixNote source={source} onChange={changeMix} /> : sourceNote(source, shown)}</span>
        </button></li> })}
        {!full ? <li><button type="button" autoFocus={left === 'add'} onClick={() => visit({ add: draft.sources.some(isMix) ? 'titles' : 'mix' }, 'add')} className="flex aspect-[7/4] w-full items-center justify-center gap-2 rounded-lg bg-foreground/5 text-[15px] font-medium hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"><Plus className="size-4" aria-hidden="true" /> Add</button></li> : null}
      </ul>}

      <fieldset className="mt-10"><legend className="mb-3 text-[17px] font-medium">Episode order</legend>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-foreground/5 p-1">{orders.map(({ value, label, icon: Icon }) => <label key={value} className={cn('flex h-12 cursor-pointer items-center justify-center gap-2.5 rounded-lg px-1 text-center text-[15px] has-focus-visible:outline-2 has-focus-visible:outline-ring max-[800px]:text-xs', draft.order === value ? 'bg-foreground font-medium text-background' : 'text-muted-foreground hover:text-foreground')}><input type="radio" name="order" className="sr-only" checked={draft.order === value} onChange={() => change({ order: value })} /><Icon className="size-[18px] shrink-0 max-[420px]:hidden" aria-hidden="true" />{label}</label>)}</div>
      </fieldset>

      <fieldset className="mt-10"><legend className="mb-3 text-[17px] font-medium">When you’re not watching</legend>
        <div className="grid grid-cols-2 gap-3 max-[600px]:grid-cols-1">{([{ value: 'going', label: 'Keeps going', hint: 'Like real TV. Join whatever is on.', icon: Clock }, { value: 'waits', label: 'Waits for you', hint: 'Picks up where you left it.', icon: CirclePause }] as const).map(({ value, label, hint, icon: Icon }) => <label key={value} className={cn('flex cursor-pointer gap-3.5 rounded-xl border-2 p-4 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring', draft.mode === value ? 'border-primary bg-foreground/10' : 'border-transparent bg-foreground/5 hover:bg-foreground/10')}><input type="radio" name="mode" className="sr-only" checked={draft.mode === value} onChange={() => change({ mode: value })} /><Icon className={cn('mt-0.5 size-5 shrink-0', draft.mode === value ? 'text-primary-text' : 'text-muted-foreground')} aria-hidden="true" /><span><span className="block text-[15px] font-medium">{label}</span><span className="mt-0.5 block text-[13px] text-muted-foreground">{hint}</span></span></label>)}</div>
      </fieldset>

      <button type="button" disabled={draft.mode === 'waits'} onClick={() => { setLeft('slots'); onView({ slots: true }) }} className="mt-9 flex w-full items-center gap-4 border-t border-border py-6 text-left focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default">
        <span className="flex-1"><span className={cn('block text-[17px] font-medium', draft.mode === 'waits' && 'text-muted-foreground')}>Time slots</span><span className="mt-1 block text-[13px] text-muted-foreground">{draft.mode === 'waits' ? 'Only on channels that keep going' : 'Put certain shows on at certain times'}</span></span>
        {draft.mode === 'going' ? <><span className="text-[15px] text-muted-foreground">{draft.slots.length || 'None'}</span><ChevronRight className="size-5" aria-hidden="true" /></> : null}
      </button>
      {id ? <Button type="button" variant="ghost" className="-ml-4 text-destructive hover:text-destructive" onClick={() => setDeleting(true)}>Delete channel</Button> : null}
    </div></div>

    <aside aria-label="Tonight" className="flex flex-col border-l border-border bg-card/60 px-10 py-[50px] max-[1100px]:border-t max-[1100px]:border-l-0 max-[800px]:px-[22px] max-[800px]:py-7 min-[1101px]:sticky min-[1101px]:top-0 min-[1101px]:h-[calc(100svh-var(--hint-bar))]">
      <div className="flex items-center justify-between gap-3"><h2 className="text-xl font-medium">{draft.mode === 'waits' ? 'Up next' : 'Tonight'}</h2>
        <Button type="button" variant="secondary" disabled={!shown?.items.length || draft.order !== 'shuffle' && !draft.slots.some(slot => slot.order === 'shuffle')} onClick={() => { setSeed(crypto.randomUUID()); setReshuffled(true) }}><Shuffle aria-hidden="true" /> Reshuffle</Button></div>
      <div className="mt-6 min-h-0 flex-1 overflow-y-auto">
        {preview.error && draft.sources.length ? <ErrorState error={preview.error} onRetry={() => void preview.refetch()} /> : null}
        {shown?.items.length ? <ol className={cn('grid grid-cols-1 gap-4 transition-opacity', preview.isPlaceholderData && 'opacity-60')}>{shown.items.slice(0, 9).map((item, index) => <li key={item.id} className="flex items-center gap-5">
          <span className={cn('w-[52px] shrink-0 text-right text-[15px] tabular-nums', index ? 'text-muted-foreground' : 'font-medium text-primary-text')}>{draft.mode === 'waits' ? index + 1 : clockTime(item.start)}</span>
          <Artwork {...picture(item)} className="h-16 w-[114px] shrink-0 rounded-lg max-[800px]:h-12 max-[800px]:w-[84px]" />
          <span className="min-w-0"><span className="block truncate text-[15px] font-medium">{item.media.name}</span><span className="mt-0.5 block truncate text-[13px] text-muted-foreground">{programmeLine(safe(item))}</span></span>
        </li>)}</ol>
          : !draft.sources.length ? <p className="text-sm leading-6 text-muted-foreground">What’s on will show here once you add something.</p>
            : preview.isFetching || shown?.pending ? <div role="status" aria-label="Working out the lineup" className="grid gap-4">{Array.from({ length: 5 }, (_, index) => <div key={index} className="flex items-center gap-5"><Skeleton className="h-4 w-[52px]" /><Skeleton className="h-16 w-[114px] rounded-lg" /><Skeleton className="h-4 flex-1" /></div>)}</div>
              : !preview.error ? <p className="text-sm leading-6 text-muted-foreground">None of your addons has episodes for these. Try another show or film.</p> : null}
        {shown?.pending ? <p role="status" className="mt-5 text-xs text-muted-foreground">Finding more episodes…</p> : null}
      </div>
      {save.error ? <p role="alert" className="mt-4 text-sm text-destructive">{save.error.message}</p> : null}
      <Button type="submit" size="lg" className="mt-5 h-[60px] w-full rounded-xl text-base max-[1100px]:h-12" disabled={!ready || save.isPending}>{save.isPending ? 'Saving…' : 'Save channel'}</Button>
      {!ready && draft.sources.length ? <p className="mt-2 text-center text-xs text-muted-foreground">{draft.name.trim() ? 'Choose a number from 1 to 999.' : 'Give the channel a name to save it.'}</p> : null}
    </aside>

    <Dialog open={Boolean(detail)} onOpenChange={next => { if (!next) setOpen(null) }}><DialogContent>{detail ? <SourceDetail source={detail} seasons={shown?.titles.find(title => title.key === sourceKey(detail))?.seasons ?? []}
      onSeasons={seasons => change({ sources: draft.sources.map(source => source === detail && !('list' in source) ? { ...source, seasons } : source) })} onRemove={() => { toggle(detail); setOpen(null) }} /> : null}</DialogContent></Dialog>
    <Dialog open={deleting} onOpenChange={setDeleting}><DialogContent><div><DialogTitle>Delete {initial.name}?</DialogTitle><DialogDescription className="mt-2">Its lineup goes too. Your watch history and lists stay as they are.</DialogDescription></div>
      {remove.error ? <p role="alert" className="text-destructive">{remove.error.message}</p> : null}
      <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setDeleting(false)}>Cancel</Button><Button type="button" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(undefined, { onSuccess: onDone })}>Delete channel</Button></div></DialogContent></Dialog>
  </form>
}

/** A mix whose page was left before its titles were in goes on looking for them here. */
function MixNote({ source, onChange }: { source: MixSource; onChange: (list: string, change: (source: MixSource) => MixSource) => void }) {
  const { data, error } = useQuery(mixQuery(source.titles ? null : { mix: source.mix, keep: [] })), { list } = source
  const found = data && !data.pending ? data : undefined, failed = Boolean(!source.titles && (error || found?.failed && found.titles.length <= source.mix.pinned.length))
  useEffect(() => { if (found && !failed) onChange(list, now => now.titles ? now : { ...now, titles: found.titles }) }, [found, failed, list, onChange])
  return failed ? 'No titles yet' : mixNote(source)
}
function sourceNote(source: Source, preview?: Preview) {
  if ('list' in source) return 'Everything on this list'
  const title = preview?.titles.find(item => item.key === sourceKey(source))
  if (title?.missing) return 'No episodes found'
  if (source.type === 'movie') return ['Film', source.releaseInfo].filter(Boolean).join(', ')
  if (source.seasons?.length) return source.seasons.length === 1 ? `Season ${source.seasons[0]} only` : `Seasons ${source.seasons.join(', ')}`
  const count = title?.seasons.filter(season => season > 0).length
  return count ? `${count} season${count === 1 ? '' : 's'}` : 'Series'
}

function SourceDetail({ source, seasons, onSeasons, onRemove }: { source: Source; seasons: number[]; onSeasons: (seasons: number[] | undefined) => void; onRemove: () => void }) {
  const chosen = 'list' in source ? undefined : (source as ChannelTitle).seasons
  return <>
    <div><DialogTitle>{source.name}</DialogTitle><DialogDescription className="mt-1">{'list' in source ? 'Plays everything on the list, including what you add to it later.' : source.type === 'movie' ? 'Plays this film.' : seasons.length > 1 ? 'Choose which seasons play.' : 'Plays every episode.'}</DialogDescription></div>
    {seasons.length > 1 ? <div role="group" aria-label="Seasons" className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant={chosen?.length ? 'secondary' : 'default'} aria-pressed={!chosen?.length} onClick={() => onSeasons(undefined)}>All seasons</Button>
      {seasons.map(season => <Button key={season} type="button" size="sm" variant={chosen?.includes(season) ? 'default' : 'secondary'} aria-pressed={Boolean(chosen?.includes(season))} onClick={() => { const next = chosen?.includes(season) ? chosen.filter(item => item !== season) : [...chosen ?? [], season].sort((a, b) => a - b); onSeasons(next.length ? next : undefined) }}>{season === 0 ? 'Specials' : `Season ${season}`}</Button>)}
    </div> : null}
    <div><Button type="button" variant="destructive" onClick={onRemove}>Remove from channel</Button></div>
  </>
}
