import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'

import { personQuery, similarQuery } from '@/api/queries'
import type { MediaPreview } from '@/api/types'
import { MediaRow } from '@/components/media-row'
import { PosterSkeleton } from '@/components/status'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useIsPhone } from '@/hooks/use-media-query'
import { mediaGrid } from '@/lib/styles'

import { castOf } from '../../../../shared/title-meta.js'
import { MediaCard } from '../media-card'

type Props = { media: MediaPreview; onOpenMedia: (media: MediaPreview) => void }
const colours = ['#eabf48', '#a294ec', '#e4715c', '#5fa777', '#6f9bf2', '#4fb3b3', '#df7fb3']
/** The same person has the same one everywhere. */
const colourOf = (name: string) => colours[[...name].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) >>> 0, 7) % colours.length]
const initials = (name: string) => { const words = name.split(/\s+/).filter(Boolean); return [words[0], ...words.length > 1 ? [words.at(-1)] : []].map(word => word && [...word][0].toUpperCase()).join('') }

/** Who is in a film or show, and what is like it. Asks for nothing until the viewer comes this far down. */
export function MoreOfThis({ media, onOpenMedia }: Props) {
  const start = useRef<HTMLDivElement>(null), [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (!start.current || seen) return
    // Just touching the bottom of the screen is not being on it.
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setSeen(true) }, { rootMargin: '0px 0px -8px' })
    observer.observe(start.current)
    return () => observer.disconnect()
  }, [seen])
  const cast = useMemo(() => [...new Set(castOf(media.raw))].slice(0, 8), [media.raw])
  const similar = useQuery({ ...similarQuery(media.type, media.id), enabled: seen }), titles = similar.data
  const some = !similar.isError && titles?.length !== 0
  if (!cast.length && !some) return null
  return (
    <div ref={start} className="title-below">
      {cast.length ? <Cast people={cast} media={media} onOpenMedia={onOpenMedia} /> : null}
      {some ? <section aria-label="More like this" aria-busy={!titles || undefined}>
        <h2>More like this</h2>
        <MediaRow>{titles ? titles.map(item => <MediaCard key={`${item.type}:${item.id}`} nameOnly media={item} onOpen={() => onOpenMedia(item)} />) : Array.from({ length: 8 }, (_, index) => <PosterSkeleton key={index} nameOnly />)}</MediaRow>
      </section> : null}
    </div>
  )
}

function Cast({ people, media, onOpenMedia }: Props & { people: string[] }) {
  const [person, setPerson] = useState<string>(), [open, setOpen] = useState(false), phone = useIsPhone(), opener = useRef<HTMLButtonElement>(null)
  return (
    <section aria-label="Cast">
      <h2>Cast</h2>
      <ul className="title-cast media-row-bleed no-scrollbar">
        {people.map(name => <li key={name}><button type="button" aria-haspopup="dialog" onClick={event => { opener.current = event.currentTarget; setPerson(name); setOpen(true) }}>
          <span aria-hidden="true" style={{ background: colourOf(name) }}>{initials(name)}</span>{name}
        </button></li>)}
      </ul>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent sheet={phone} className={phone ? 'max-h-[85dvh]' : 'sm:max-w-3xl'} onCloseAutoFocus={event => { event.preventDefault(); opener.current?.focus({ preventScroll: true }) }}>
          <DialogTitle className="pr-8 text-xl [overflow-wrap:anywhere]">{person}</DialogTitle><DialogDescription className="sr-only">Titles they are in.</DialogDescription>
          {person ? <TheirTitles name={person} media={media} onOpenMedia={next => { setOpen(false); onOpenMedia(next) }} /> : null}
        </DialogContent>
      </Dialog>
    </section>
  )
}

function TheirTitles({ name, media, onOpenMedia }: Props & { name: string }) {
  const { data, isFetching, error, refetch } = useQuery(personQuery(name))
  const titles = data?.items.filter(item => item.id !== media.id || item.type !== media.type) ?? [], looking = isFetching && !titles.length || Boolean(data?.pending) && !error
  if (!looking && !titles.length) return error || data?.failed
    ? <div role="alert" className="grid min-h-40 place-content-center justify-items-center gap-3 text-center"><p>Could not load these.</p><Button variant="secondary" onClick={() => void refetch()}>Try again</Button></div>
    : <p className="grid min-h-40 place-content-center text-muted-foreground">Nothing else found.</p>
  return (
    <div className={mediaGrid} aria-busy={looking || undefined}>
      {titles.map(item => <MediaCard key={`${item.type}:${item.id}`} nameOnly media={item} onOpen={() => onOpenMedia(item)} />)}
      {looking ? Array.from({ length: Math.max(1, 6 - titles.length) }, (_, index) => <PosterSkeleton key={index} nameOnly />) : null}
    </div>
  )
}
