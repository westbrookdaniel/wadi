import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Play, X } from 'lucide-react'
import { buttons } from '@/features/controller/buttons'
import { Button } from '@/components/ui/button'
import { useMediaQuery, useSourcesBelow } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'
import type { Episode } from '../types'

export function NextEpisodePrompt({ episode, seconds, paused = false, sourcesOpen = false, onContinue, onCancel }: { episode: Episode; seconds: number; paused?: boolean; sourcesOpen?: boolean; onContinue: () => void; onCancel: () => void }) {
  // Neither a short screen nor what the sources leave of a phone has room for all of it beside the controls.
  const short = useMediaQuery('(max-height: 500px)'), below = useSourcesBelow()
  const [remaining, setRemaining] = useState(seconds)
  const continueRef = useRef(onContinue)
  const completed = useRef(false)
  useEffect(() => { continueRef.current = onContinue }, [onContinue])
  useEffect(() => {
    const interval = setInterval(() => { if (!document.hidden && !paused) setRemaining(value => Math.max(0, value - 1)) }, 1000)
    return () => clearInterval(interval)
  }, [paused])
  useEffect(() => { if (remaining === 0 && !completed.current) { completed.current = true; continueRef.current() } }, [remaining])
  const play = () => { if (!completed.current) { completed.current = true; onContinue() } }
  const close = buttons(() => ({ b: { label: 'Close', run: onCancel } }))
  const label = `Up next · S${episode.season} E${episode.episode}`, status = paused ? 'Countdown paused' : `Playing in ${remaining} seconds`
  const progress = <div className="h-full bg-primary transition-[width]" style={{width:`${remaining / seconds * 100}%`}} />
  const small = <section ref={close} aria-label="Up next" data-over-sources={sourcesOpen || undefined} className={cn('dark flex items-center gap-2 overflow-hidden rounded-2xl border border-white/15 bg-zinc-950/95 py-2 pr-2 pl-4 text-white shadow-xl', sourcesOpen ? 'fixed z-[51]' : 'absolute z-20 right-6 bottom-(--player-above-controls) left-6 sm:left-auto sm:w-[380px]')}>
    <div className="min-w-0 flex-1"><p className="truncate text-xs text-white/55">{label}</p><h3 className="truncate text-sm font-medium">{episode.title}</h3><p role="status" className="truncate text-xs text-white/60">{status}</p></div>
    <Button data-lands="" size="sm" className="h-11" onClick={play}><Play className="size-4" />Play now</Button>
    <button aria-label="Cancel autoplay" onClick={onCancel} className="grid size-11 shrink-0 place-items-center rounded hover:bg-white/10"><X className="size-4" /></button>
    <div className="absolute inset-x-0 bottom-0 h-1 bg-white/10">{progress}</div>
  </section>
  // The sources are outside the player, so only something else outside it can go over them.
  if (short || below && sourcesOpen) return sourcesOpen ? createPortal(small, document.body) : small
  return <section ref={close} aria-label="Up next" className="absolute right-6 bottom-(--player-above-controls) left-6 z-20 rounded-2xl border border-white/15 bg-zinc-950/95 p-5 text-white shadow-xl sm:left-auto sm:w-[380px]">
    <div className="flex items-center justify-between"><span className="text-xs uppercase tracking-widest text-white/55">{label}</span><button aria-label="Cancel autoplay" onClick={onCancel} className="rounded p-2 hover:bg-white/10"><X className="size-4" /></button></div>
    <h3 className="mt-1 line-clamp-2 text-xl font-medium">{episode.title}</h3><p role="status" className="mt-2 text-sm text-white/60">{status}</p>
    <div className="mt-4 flex flex-wrap gap-2"><Button data-lands="" onClick={play}><Play className="size-4" />Play now</Button><Button variant="ghost" onClick={onCancel}>Stay here</Button></div>
    <div className="mt-4 h-1 overflow-hidden rounded bg-white/10">{progress}</div>
  </section>
}
