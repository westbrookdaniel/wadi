import { useContext, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type { MediaPreview } from '@/api/types'
import { Artwork } from '@/components/artwork'
import { Skeleton } from '@/components/ui/skeleton'
import { contentSection, sectionAction, sectionHeading } from '@/lib/styles'
import { hasSeen, useSpoilers } from '@/features/media/spoilers'
import { ReleaseContext } from './release-feed'

type OpenMedia = (media: MediaPreview, videoId?: string | null) => void
type Release = React.ContextType<typeof ReleaseContext>['releases'][number]

export function NewEpisodesSection({ onOpenMedia }: { onOpenMedia: OpenMedia }) {
  const { releases, waiting, incomplete, preferences } = useContext(ReleaseContext)
  const upcoming = preferences.showCalendar ? releases.filter(item => item.episode.releaseState === 'upcoming') : []
  const recent = releases.filter(item => item.episode.releaseState === 'released' && !item.episode.watched).reverse()
  const [expanded, setExpanded] = useState(false), { hidesPicture, hidesTitle } = useSpoilers()
  // Recent first, then what is coming, when Settings asks for it. Nothing to show takes no room on Home.
  const visible = [...recent, ...upcoming]
  if (!visible.length && !waiting) return null
  return <section className={contentSection}>
    <div className={sectionHeading}>
      <div>
        <h2 className="m-0 tracking-normal">New episodes</h2>
        <p className="m-0 text-sm text-muted-foreground">{[recent.length || !visible.length ? `Last ${preferences.days} days` : '', upcoming.length ? 'Next 7 days' : ''].filter(Boolean).join(' · ')}</p>
      </div>
      {visible.length > 6 && <button type="button" className={sectionAction} aria-expanded={expanded} aria-label={`${expanded ? 'Show fewer' : 'See all'} new episodes`} onClick={() => setExpanded(!expanded)}>{expanded ? 'Show fewer' : <>See all<ArrowRight className="size-3.5" aria-hidden="true" /></>}</button>}
    </div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-busy={waiting}>
      {visible.slice(0, expanded ? visible.length : 6).map(({ show, episode }, index) => <button type="button" key={index} className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-card/60 p-2.5 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring" onClick={() => onOpenMedia({ id: show.media_id, type: 'series', name: show.title, poster: show.poster ?? undefined, raw: { id: show.media_id, type: 'series' } }, episode.releaseState === 'upcoming' ? null : episode.id)}>
        <Artwork src={episode.thumbnail} spoiler={hidesPicture(hasSeen(episode))} fallback={show.poster ?? undefined} className="aspect-video w-28 shrink-0 rounded-md" />
        <div className="min-w-0 flex-1"><p className="text-xs font-medium text-primary-text">{[episode.releaseState === 'upcoming' ? 'Upcoming' : '', releaseDate(episode), episode.releaseState === 'upcoming' && episode.releasePrecision === 'date' ? 'Time unconfirmed' : ''].filter(Boolean).join(' · ')}</p><h3 className="mt-0.5 truncate text-sm font-medium">{show.title}</h3><p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">S{episode.season ?? '?'} · E{episode.episode ?? '?'}{hidesTitle(hasSeen(episode)) ? null : ` — ${episode.title}`}</p></div>
      </button>)}
      {/* Slots keep their place while shows are still answering, so nothing on the page moves for each one. */}
      {waiting && Array.from({ length: Math.max(0, 6 - visible.length) }, (_, index) => <Skeleton key={visible.length + index} className="h-[85px] rounded-lg" />)}
    </div>
    {incomplete ? <p className="text-xs text-muted-foreground">Some release information is unavailable or out of date. Up to 50 shows are tracked; choose a smaller list in Home settings.</p> : null}
  </section>
}

function releaseDate({ released, releasePrecision }: Release['episode']) {
  return released ? new Date(released).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: releasePrecision === 'date' ? 'UTC' : undefined }) : ''
}
