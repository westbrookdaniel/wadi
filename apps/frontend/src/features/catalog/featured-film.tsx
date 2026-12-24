import { useQuery } from '@tanstack/react-query'
import { EyeOff, Pause, Play } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { catalogQuery } from '@/api/queries'
import type { CatalogEntry, MediaPreview } from '@/api/types'
import { Skeleton } from '@/components/ui/skeleton'
import { Artwork } from '@/components/artwork'
import { useDismissals } from '@/features/for-you/use-dismissals'
import type { PickedTitle } from '@/features/for-you/use-picks'

export function FeaturedFilm({ entry, onOpen, rotate = true }: { entry: CatalogEntry; onOpen: (media: MediaPreview) => void; rotate?: boolean }) {
  const query = useQuery(catalogQuery(entry.catalog.type, entry.catalog.id, { addon_id: entry.addon_id }))
  return <FeaturedTitles items={query.data ?? []} loading={query.isLoading} failed={Boolean(query.error)} onOpen={onOpen} rotate={rotate} />
}

function runtime(minutes: unknown) {
  if (typeof minutes !== 'number' || minutes < 1) return null
  const hours = Math.floor(minutes / 60)
  return [hours ? `${hours} h` : '', minutes % 60 ? `${minutes % 60} min` : ''].filter(Boolean).join(' ')
}
const details = (film: MediaPreview) => [film.releaseInfo, film.type === 'series' ? 'Series' : runtime(film.raw.runtime) ?? 'Film'].filter(Boolean).join(', ')

/** Titles at the top of Home. Picks also say why they are there and can be turned down. */
export function FeaturedTitles({ items, picks = false, loading = false, failed = false, onOpen, rotate = true }: { items: Array<MediaPreview | PickedTitle>; picks?: boolean; loading?: boolean; failed?: boolean; onOpen: (media: MediaPreview) => void; rotate?: boolean }) {
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [interacting, setInteracting] = useState(false)
  const { notice, isGone, dismiss, undo } = useDismissals(interacting)
  const undoButton = useRef<HTMLButtonElement>(null)
  const watchButton = useRef<HTMLButtonElement>(null)
  const films = items.filter(item => (item.background || item.poster) && !isGone(item)).slice(0, 6)
  useEffect(() => {
    if (!rotate || paused || interacting || notice || films.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = window.setInterval(() => {
      if (!document.hidden) setIndex(current => (current + 1) % films.length)
    }, 8000)
    return () => window.clearInterval(timer)
  }, [films.length, paused, interacting, notice, rotate])
  // The button that was pressed is gone with its title, so focus moves to the way back.
  useEffect(() => { if (notice && !notice.failed) undoButton.current?.focus({ preventScroll: true }) }, [notice])
  const film = films[index % Math.max(1, films.length)]
  if (!film && !notice) return <section className="featured-film !bg-muted" aria-label={loading ? 'Loading suggestions' : 'No suggestions available'}>{loading ? <Skeleton className="absolute inset-0 rounded-[14px]" /> : <p className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">{failed ? 'Suggestions are temporarily unavailable.' : 'No suggestions available.'}</p>}</section>
  const reason = film && 'reason' in film ? film.reason : null
  return (
    <section className="featured-film" aria-label="Suggestions" onMouseEnter={() => setInteracting(true)} onMouseLeave={() => setInteracting(false)} onFocus={() => setInteracting(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setInteracting(false) }}>
      {film ? <div key={`${film.type}:${film.id}`} className="featured-film-slide">
        <Artwork className="featured-film-art" src={film.background} fallback={film.poster} eager />
        <div className="featured-film-shade" />
        <div className="featured-film-copy">
          {reason ? <p className="mb-2.5 text-[13px] font-medium text-primary">{reason}</p> : null}
          <h2 className="max-w-lg text-[clamp(1.8rem,3vw,3rem)] leading-[1.08] font-semibold tracking-tight text-white">{film.name}</h2>
          <p className="mt-3 text-xs text-white/65">{picks ? details(film) : [film.releaseInfo, film.type === 'series' ? 'Series' : 'Film'].filter(Boolean).join(' · ')}</p>
          {film.description ? <p className="mt-3 max-w-md text-[13px] leading-6 text-white/70 line-clamp-2">{film.description}</p> : null}
          <div className="mt-5 flex flex-wrap gap-2.5">
            <button ref={watchButton} type="button" onClick={() => onOpen(film)} className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-xs font-semibold text-black hover:bg-white/85 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
              <Play className="size-3.5 fill-current" aria-hidden="true" /> Watch
            </button>
            {picks ? <button type="button" onClick={() => dismiss(film, index % films.length)} className="inline-flex items-center gap-2 rounded-lg bg-black/60 px-4 py-2.5 text-xs font-medium text-white hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
              <EyeOff className="size-3.5" aria-hidden="true" /> Not for me
            </button> : null}
          </div>
        </div>
      </div> : <p className="absolute inset-0 grid place-items-center text-sm text-white/65">No more suggestions today.</p>}
      {picks ? <div role="status" className="absolute inset-x-4 top-4 z-10 flex justify-end">
        {notice ? <p className="flex min-w-0 items-center gap-1 rounded-lg bg-black/75 py-1 pr-1 pl-3.5 text-xs text-white">
          <span className="min-w-0 truncate py-2 pr-2.5">{notice.failed ? 'That was not saved. Try again.' : `${notice.media.name} won’t be suggested again`}</span>
          {notice.failed ? null : <button ref={undoButton} type="button" onClick={() => { setIndex(notice.position); undo(); watchButton.current?.focus({ preventScroll: true }) }} className="shrink-0 rounded-md px-2.5 py-2 font-semibold underline underline-offset-3 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white">Undo</button>}
        </p> : null}
      </div> : null}
      {films.length > 1 ? <div className="absolute bottom-5 right-5 z-10 flex items-center gap-2">
        {films.map((item, position) => <button key={`${item.type}:${item.id}`} type="button" aria-label={`Show ${item.name}`} aria-pressed={position === index % films.length} onClick={() => { setIndex(position); setPaused(true) }} className="flex h-7 items-center px-1"><span className={`h-1 rounded-full transition-all ${position === index % films.length ? 'w-6 bg-white' : 'w-2 bg-white/35'}`} /></button>)}
        {rotate ? <button type="button" aria-label={paused ? 'Play suggestions' : 'Pause suggestions'} onClick={() => setPaused(value => !value)} className="p-2 text-white/70">{paused ? <Play className="size-3 fill-current" /> : <Pause className="size-3 fill-current" />}</button> : null}
      </div> : null}
    </section>
  )
}
