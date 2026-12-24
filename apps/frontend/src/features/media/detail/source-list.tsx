import { onlineManager } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ChevronDown, Download, EyeOff, LoaderCircle, RotateCw } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'

import { AddonAvatar } from '@/components/addon-avatar'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

import type { RankedSource } from './auto-pick'
import { HoldStill } from './hold-still'
import { reallyMoved } from './really-moved'
import { tellApart } from './source-facts'
import { SourceRow } from './source-row'
import { parseStreamMetadata, resolutionLabel } from './stream-metadata'
import type { PlaybackTarget, PlayableStream } from './types'
import { useSourcePick } from './use-source-pick'
import type { Sources } from './use-streams'

const everything = ''

/** Every source for one video: the one Wadi would start, then the rest by resolution. */
export function SourceList({ sources, target, best = true, without = [], onPlay }: {
  sources: Sources
  target?: PlaybackTarget
  /** Off where something is already playing. */
  best?: boolean
  /** Links shown elsewhere, such as the one that is playing. */
  without?: Array<string | undefined>
  onPlay: (stream: PlayableStream) => void
}) {
  const { settings, ranked, pick: settled, deciding } = useSourcePick(sources, target)
  const [addon, setAddon] = useState(everything)
  const picks = best && settings.enabled
  const pick = picks && (!addon || settled?.stream.addon_id === addon) ? settled : undefined

  const root = useRef<HTMLDivElement>(null), pointed = useRef(false)
  // The best source leaves its group for the top, unless that would move rows someone may be about to press.
  const [lifted, setLifted] = useState<string>()
  const pickKey = pick?.key, shown = useRef(false), any = ranked.length > 0
  useLayoutEffect(() => {
    if (pickKey && (!shown.current || window.matchMedia?.('(hover: hover)').matches && !root.current?.matches(pointed.current ? ':hover, :focus-within' : ':focus-within'))) setLifted(pickKey)
    shown.current = any
  }, [pickKey, any])

  const hiddenLinks = without.join('\n')
  // Only while it is shown up there. Anything else keeps its row in the list.
  const top = lifted === pickKey ? lifted : undefined
  const { groups, download, hidden, hints } = useMemo(() => {
    const skip = new Set(hiddenLinks.split('\n'))
    const rows = (settings.enabled ? ranked : [...ranked].sort((a, b) => a.index - b.index))
      .filter(row => (!addon || row.stream.addon_id === addon) && row.key !== top && !(row.stream.url && skip.has(row.stream.url)))
    // Rules only ever guide what Wadi picks, so without that there is nothing they hide.
    const hidden = settings.enabled ? rows.filter(row => row.hidden) : []
    const download = rows.filter(row => row.start === 'download' && !hidden.includes(row))
    // These rows have no heading, so they say their resolution.
    const folded = new Set([...download, ...hidden].map(row => row.stream))
    const groups = new Map<number, RankedSource[]>()
    for (const row of rows) {
      if (row.start === 'download' || settings.enabled && row.hidden) continue
      const resolution = parseStreamMetadata(row.stream).resolution.value ?? 0
      groups.set(resolution, [...groups.get(resolution) ?? [], row])
    }
    return {
      groups: [...groups].sort(([a], [b]) => b - a), download, hidden,
      hints: tellApart(rows.map(row => row.stream), stream => folded.has(stream)),
    }
  }, [ranked, settings.enabled, addon, top, hiddenLinks])

  const latest = useRef(onPlay)
  useEffect(() => { latest.current = onPlay })
  const play = useCallback((stream: PlayableStream) => latest.current(stream), [])
  const addons = useMemo(() => new Map(sources.addons.map(item => [item.addon.id, item.addon])), [sources.addons])
  const row = ({ key, stream }: RankedSource, whole = false) => <SourceRow key={key} stream={stream} addon={addons.get(stream.addon_id ?? '')} whole={whole} hint={hints.get(stream)} onPlay={play} />

  const total = sources.data.length, failed = sources.addons.filter(item => item.state === 'failed')
  const online = useSyncExternalStore(changed => onlineManager.subscribe(changed), () => onlineManager.isOnline())
  if (sources.error) return <div role="alert" className="grid gap-3 text-sm"><p>Could not load your addons. {sources.error.message}</p><Button className="justify-self-start" variant="secondary" onClick={() => void sources.refetch()}>Retry</Button></div>
  const listed = groups.length > 0 || Boolean(pick)
  return (
    <div className="source-list" ref={root} onKeyDown={moveBetweenRows} onPointerMove={event => { pointed.current ||= reallyMoved(event) }}>
      <AddonChips sources={sources} selected={addon} onSelect={id => { setAddon(id); setLifted(settled?.key) }} />
      <p role="status" className="sr-only">{sources.isSearching ? total ? `${sourceCount(total)} so far` : '' : total ? sourceCount(total) : ''}</p>
      <div className="source-scroll" data-lands="">
        <HoldStill rows={ranked}>
          {!total && sources.isSearching ? <SourceRowsSkeleton best={picks} /> : !total ? (
            <div role="status" className="source-message">
              <strong>{!online ? 'You’re offline' : failed.length ? 'No sources loaded' : 'No sources found'}</strong>
              {online ? <p>{failed.length ? 'Try the addons above again, or check them in settings.' : 'Your addons have nothing for this yet.'}</p> : null}
            </div>
          ) : picks && !addon || pick ? (
            pick ? <SourceRow key={pick.key} stream={pick.stream} addon={addons.get(pick.stream.addon_id ?? '')} best={reasonFor(pick, target) ?? `From ${addons.get(pick.stream.addon_id ?? '')?.manifest.name ?? 'your addons'}`} onPlay={play} />
              : deciding ? <Skeleton className="source-best-space rounded-[14px]" />
              : <NoPick everythingHidden={!listed && !download.length} waits={!listed && download.length > 0} count={hidden.length} />
          ) : null}
          {groups.map(([resolution, rows]) => (
            <section key={resolution} aria-label={resolution ? resolutionLabel(resolution) : 'Other'}>
              {resolution || groups.length > 1 ? <h4 className="source-heading">{resolution ? resolutionLabel(resolution) : 'Other'} <span>{rows.length}</span></h4> : null}
              {rows.map(item => row(item))}
            </section>
          ))}
          {download.length ? <Fold icon={<Download aria-hidden="true" />} title="Need to download first" count={download.length} open={!listed && !deciding}>{() => download.map(item => row(item, true))}</Fold> : null}
          {hidden.length ? <Fold icon={<EyeOff aria-hidden="true" />} title="Hidden by your rules" count={hidden.length}>{() => hidden.map(item => row(item, true))}</Fold> : null}
          {failed.map(({ addon, name, message }) => <p key={addon.id} role="alert" className="source-problem">{name}: {message}</p>)}
        </HoldStill>
      </div>
    </div>
  )
}

const sourceCount = (count: number) => `${count} ${count === 1 ? 'source' : 'sources'}`

function reasonFor(row: RankedSource, target?: PlaybackTarget) {
  if (row.start === 'download') return 'Has to download first'
  if (row.sameRelease && target?.mediaType === 'series') return 'Same release you watched last episode'
  if (row.preferredAddon) return 'From the addon you prefer'
  if (row.reliability > 0) return 'Has played well before'
}

function NoPick({ everythingHidden, waits, count }: { everythingHidden: boolean; waits: boolean; count: number }) {
  return <div className="source-message source-best-space">
    {everythingHidden ? <><strong>{count === 1 ? 'Your rules hide the only source' : `Your rules hide all ${count} sources`}</strong><p>You can still play one from the list below, or <Link to="/settings/playback/fine-tuning">change your rules</Link>.</p></>
      : waits ? <><strong>These all have to download first</strong><p>Pick one to start its download, or <Link to="/settings/playback/fine-tuning">change your rules</Link>.</p></>
      : <><strong>Nothing here for Wadi to pick</strong><p>Choose any source below.</p></>}
  </div>
}

function AddonChips({ sources, selected, onSelect }: { sources: Sources; selected: string; onSelect: (addon: string) => void }) {
  const counts = new Map<string | undefined, number>()
  for (const stream of sources.data) counts.set(stream.addon_id, (counts.get(stream.addon_id) ?? 0) + 1)
  if (!sources.addons.length) return sources.isSearching ? <div className="source-chips"><Skeleton className="h-full w-16 rounded-[10px]" /><Skeleton className="h-full w-18 rounded-[10px]" /></div> : null
  return (
    <div className="source-chips" role="group" aria-label="Show sources from">
      <button type="button" aria-label={`All addons, ${sourceCount(sources.data.length)}`} aria-pressed={!selected} onClick={() => onSelect(everything)}><span className="max-[800px]:hidden">All</span>{sources.data.length}</button>
      {sources.addons.map(({ addon, name, state, message, onRetry }) => {
        const count = counts.get(addon.id) ?? 0, failed = state === 'failed', idle = !failed && !count
        return <button key={addon.id} type="button" data-failed={failed || undefined} data-empty={idle && state === 'done' || undefined} title={failed ? `${name}: ${message}` : name} aria-pressed={failed ? undefined : selected === addon.id} aria-disabled={idle || undefined}
          aria-label={failed ? `Retry ${name}` : state === 'searching' ? `${name}, still searching` : `${name}, ${sourceCount(count)}`}
          onClick={() => { if (failed) onRetry(); else if (!idle) onSelect(selected === addon.id ? everything : addon.id) }}>
          <AddonAvatar manifest={addon.manifest} sourceUrl={addon.source_url} fallback={name} className="size-[22px] rounded-md" />
          {failed ? 'Retry' : state === 'searching' ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" /> : count}
        </button>
      })}
    </div>
  )
}

function Fold({ icon, title, count, open: opens = false, children }: { icon: ReactNode; title: string; count: number; open?: boolean; children: () => ReactNode }) {
  const [chosen, setChosen] = useState<boolean>()
  const open = chosen ?? opens
  return <section aria-label={title}>
    <button type="button" className="source-fold" aria-expanded={open} onClick={() => setChosen(!open)}>{icon}<span>{title}</span><span>{count}</span><ChevronDown aria-hidden="true" /></button>
    {open ? children() : null}
  </section>
}

export function SourcesHeading({ sources, children }: { sources: Sources; children: ReactNode }) {
  return <span className="flex min-w-0 items-center justify-between gap-3">
    <span className="min-w-0 text-foreground">{children}</span>
    <Button type="button" variant="ghost" size="icon" className="pointer-coarse:size-11" aria-label="Look for sources again" disabled={sources.isFetching} onClick={() => void sources.refetch()}><RotateCw aria-hidden="true" /></Button>
  </span>
}

export function SourceRowsSkeleton({ best = true }: { best?: boolean }) {
  return <div role="status" aria-label="Loading sources">
    {best ? <Skeleton className="source-best-space mb-6 rounded-[14px]" /> : null}
    {Array.from({ length: 6 }, (_, index) => (
      <div key={index} className="flex h-14 items-center gap-3 px-3">
        <Skeleton className="size-8 shrink-0 rounded-lg" />
        <div className="grid flex-1 gap-2"><Skeleton className="h-3.5 w-1/2 rounded-full" /><Skeleton className="h-3 w-1/3 rounded-full" /></div>
        <Skeleton className="h-3 w-12 rounded-full" />
      </div>
    ))}
  </div>
}

function moveBetweenRows(event: KeyboardEvent<HTMLDivElement>) {
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) || !(event.target instanceof Element) || !event.target.matches('[data-source]')) return
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-source]:not(:disabled)')], index = rows.indexOf(event.target as HTMLElement)
  const next = event.key === 'Home' ? rows[0] : event.key === 'End' ? rows.at(-1) : rows[index + (event.key === 'ArrowUp' ? -1 : 1)]
  if (!next) return
  event.preventDefault()
  event.stopPropagation()
  next.focus()
}
