import { useLayoutEffect, useRef, useState } from 'react'

import type { MediaPreview } from '@/api/types'
import { PosterSkeleton } from '@/components/status'
import { MediaCard } from '@/features/media/media-card'
import { contentSection, mediaGrid, sectionHeading } from '@/lib/styles'

import type { PickedTitle } from './use-picks'

/** One row of picks in the normal poster grid: as many as fit across, and no second line. */
export function SuggestedRow({ picks, isLoading, onOpen }: { picks: PickedTitle[]; isLoading: boolean; onOpen: (media: MediaPreview) => void }) {
  const grid = useRef<HTMLDivElement>(null)
  const [columns, setColumns] = useState(6)
  useLayoutEffect(() => {
    const element = grid.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const tracks = getComputedStyle(element).gridTemplateColumns.split(' ').filter(track => track.endsWith('px')).length
      if (tracks) setColumns(tracks)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [isLoading])
  if (!isLoading && !picks.length) return null
  return (
    <section className={contentSection} aria-label="Suggested">
      <div className={sectionHeading}><div><h2 className="m-0 tracking-normal">Suggested</h2></div></div>
      <div ref={grid} className={mediaGrid} {...(isLoading ? { role: 'status', 'aria-label': 'Loading suggestions' } : {})}>
        {isLoading
          ? Array.from({ length: columns }, (_, index) => <PosterSkeleton key={index} />)
          : picks.slice(0, columns).map(item => <MediaCard key={`${item.type}-${item.id}`} media={item} onOpen={() => onOpen(item)} />)}
      </div>
    </section>
  )
}
