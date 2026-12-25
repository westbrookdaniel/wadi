import { EyeOff, Pause, Play } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { MediaPreview } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Artwork } from '@/components/artwork'
import { useDismissals } from '@/features/for-you/use-dismissals'
import { buttons } from '@/features/controller/buttons'
import { cn } from '@/lib/utils'
import { TOP_TITLES, type TopFilm } from './top-of-home'

function runtime(minutes: unknown) {
  if (typeof minutes !== 'number' || minutes < 1) return null
  const hours = Math.floor(minutes / 60)
  return [hours ? `${hours} h` : '', minutes % 60 ? `${minutes % 60} min` : ''].filter(Boolean).join(' ')
}
const details = (film: MediaPreview) => [film.releaseInfo, film.type === 'series' ? 'Series' : runtime(film.raw.runtime) ?? 'Film'].filter(Boolean).join(', ')

const previewSize = 'h-[300px] min-h-0! rounded-[20px]!'
const keyOf = (film: MediaPreview) => `${film.type}:${film.id}`
/** The first film at or after a place, going round. */
const nextAt = (keys: string[], from: number) => { const after = keys.findIndex((key, index) => key && index >= from); return after < 0 ? keys.findIndex(Boolean) : after }

/**
 * Titles at the top of Home. Picks can be turned down. A null is a title still on its way: it keeps its place, and the
 * one on screen stays there when it arrives. `preview` only shows them, for Settings.
 */
export function FeaturedTitles({ films: all, loading = false, failed = false, onRetry, onOpen, rotate = true, preview = false }: { films: (TopFilm | null)[]; loading?: boolean; failed?: boolean; onRetry?: () => void; onOpen?: (media: MediaPreview) => void; rotate?: boolean; preview?: boolean }) {
  const [current, setCurrent] = useState({ key: '', at: 0 })
  const [paused, setPaused] = useState(false)
  const [interacting, setInteracting] = useState(false)
  const { notice, isGone, dismiss, undo } = useDismissals(interacting)
  const undoButton = useRef<HTMLButtonElement>(null)
  const watchButton = useRef<HTMLButtonElement>(null)
  const films = all.filter(film => !film || !isGone(film)).slice(0, TOP_TITLES), keys = films.map(film => film ? keyOf(film) : '')
  const found = current.key ? keys.indexOf(current.key) : -1, index = found < 0 ? nextAt(keys, current.at) : found, film = films[index]
  if (film && (found < 0 || index !== current.at)) setCurrent({ key: keys[index], at: index })
  const order = keys.join('\n')
  useEffect(() => {
    const keys = order.split('\n')
    if (!rotate || paused || interacting || notice || keys.filter(Boolean).length < 2 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const timer = window.setInterval(() => {
      if (!document.hidden) setCurrent(({ at }) => { const next = nextAt(keys, at + 1); return { key: keys[next], at: next } })
    }, 8000)
    return () => window.clearInterval(timer)
  }, [order, paused, interacting, notice, rotate])
  // The button that was pressed is gone with its title, so focus moves to the way back.
  useEffect(() => { if (notice && !notice.failed) undoButton.current?.focus({ preventScroll: true }) }, [notice])
  if (!film && !notice) return <section className={cn('featured-film !bg-muted', preview && previewSize)} aria-label={loading ? 'Loading suggestions' : failed ? 'Suggestions' : 'No suggestions available'}>{loading ? <Skeleton className="absolute inset-0 rounded-[14px]" /> : <div role={failed ? 'alert' : undefined} className="absolute inset-0 grid place-content-center justify-items-center gap-3 text-sm text-muted-foreground">{failed ? <>Couldn’t load suggestions{onRetry ? <Button variant="outline" size="sm" onClick={onRetry}>Try again</Button> : null}</> : 'No suggestions available.'}</div>}</section>
  const count = films.filter(Boolean).length
  return (
    <section ref={buttons(() => ({ save: preview || !film ? undefined : film }))} className={cn('featured-film', preview && previewSize)} aria-label={preview ? 'Preview' : 'Suggestions'} onMouseEnter={() => setInteracting(true)} onMouseLeave={() => setInteracting(false)} onFocus={() => setInteracting(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setInteracting(false) }}>
      {film ? <div key={`${film.type}:${film.id}`} className="featured-film-slide">
        <Artwork className="featured-film-art" src={film.background} fallback={film.poster} eager />
        <div className="featured-film-shade" />
        <div className="featured-film-copy">
          {film.label ? <p className="mb-2.5 truncate text-[13px] font-medium text-primary">{film.label}</p> : null}
          <h2 className="max-w-lg text-[clamp(1.8rem,3vw,3rem)] leading-[1.08] font-semibold tracking-tight text-white">{film.name}</h2>
          <p className="mt-3 text-xs text-white/65">{details(film)}</p>
          {film.description && !preview ? <p className="mt-3 max-w-md text-[13px] leading-6 text-white/70 line-clamp-2">{film.description}</p> : null}
          {preview ? null : <div className="mt-5 flex flex-wrap gap-2.5">
            <button ref={watchButton} type="button" onClick={() => onOpen?.(film)} className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-xs font-semibold text-black hover:bg-white/85 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
              <Play className="size-3.5 fill-current" aria-hidden="true" /> Watch
            </button>
            {film.pick ? <button type="button" onClick={() => dismiss(film, index)} className="inline-flex items-center gap-2 rounded-lg bg-black/60 px-4 py-2.5 text-xs font-medium text-white hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
              <EyeOff className="size-3.5" aria-hidden="true" /> Not for me
            </button> : null}
          </div>}
        </div>
      </div> : <p className="absolute inset-0 grid place-items-center text-sm text-white/65">No more suggestions today.</p>}
      {preview ? loading ? null : <p className="absolute top-5 right-5 z-10 rounded-full bg-black/65 px-3.5 py-1.5 text-sm font-medium text-white">{count === 1 ? '1 title' : `${count} titles`}</p> : all.some(film => film?.pick) ? <div role="status" className="absolute inset-x-4 top-4 z-10 flex justify-end">
        {notice ? <p className="flex min-w-0 items-center gap-1 rounded-lg bg-black/75 py-1 pr-1 pl-3.5 text-xs text-white">
          <span className="min-w-0 truncate py-2 pr-2.5">{notice.failed ? 'That was not saved. Try again.' : `${notice.media.name} won’t be suggested again`}</span>
          {notice.failed ? null : <button ref={undoButton} type="button" onClick={() => { setCurrent({ key: keyOf(notice.media), at: notice.position }); undo(); watchButton.current?.focus({ preventScroll: true }) }} className="shrink-0 rounded-md px-2.5 py-2 font-semibold underline underline-offset-3 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white">Undo</button>}
        </p> : null}
      </div> : null}
      {films.length > 1 ? <div className="absolute bottom-5 right-5 z-10 flex items-center gap-2">
        {films.map((item, at) => {
          const dot = <span className={`h-1 rounded-full transition-all ${at === index ? 'w-6 bg-white' : 'w-2 bg-white/35'}`} />
          return item && !preview ? <button key={keys[at]} type="button" aria-label={`Show ${item.name}`} aria-pressed={at === index} onClick={() => { setCurrent({ key: keys[at], at }); setPaused(true) }} className="flex h-7 items-center px-1">{dot}</button> : <span key={at} className="flex h-7 items-center px-1">{dot}</span>
        })}
        {rotate && !preview ? <button type="button" aria-label={paused ? 'Play suggestions' : 'Pause suggestions'} onClick={() => setPaused(value => !value)} className="p-2 text-white/70">{paused ? <Play className="size-3 fill-current" /> : <Pause className="size-3 fill-current" />}</button> : null}
      </div> : null}
    </section>
  )
}
