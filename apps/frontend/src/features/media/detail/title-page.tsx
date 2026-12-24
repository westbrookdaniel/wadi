import { ArrowLeft, Star } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import type { MediaPreview } from '@/api/types'
import { buttons } from '@/features/controller/buttons'
import { Artwork } from '@/components/artwork'
import { Skeleton } from '@/components/ui/skeleton'
import { stringValue } from '@/lib/utils'

import { titleFacts } from './title-facts'

/** A film or show: what it is over its artwork, the rest under that, and its episodes or sources beside all of it. */
export function TitlePage({ media, detailsLoading = false, actions, side, sideLabel, below, onBack }: {
  media: MediaPreview
  /** Only the opened card is known so far. */
  detailsLoading?: boolean
  actions: ReactNode
  side: ReactNode
  sideLabel: string
  below?: ReactNode
  onBack: () => void
}) {
  const { facts, rating } = titleFacts(media)
  return (
    <div ref={buttons(() => ({ save: media }))} aria-label={`${media.name} details`} role="group">
      <div className="title-page">
        <div className="title-hero">
          <div className="title-top">
            <div className="title-art" aria-hidden="true"><Artwork eager src={stringValue(media.raw.background)} fallback={media.poster} className="size-full" /></div>
            <button type="button" className="title-back" aria-label="Back" onClick={onBack}><ArrowLeft aria-hidden="true" /></button>
            <div className="title-head">
              <h1>{media.name}</h1>
              {facts.length || rating ? <p className="title-facts">
                {facts.map(fact => <span key={fact}>{fact}</span>)}
                {rating ? <span className="title-rating"><Star aria-hidden="true" /><span className="sr-only">Rated </span>{rating}</span> : null}
              </p> : detailsLoading ? <Skeleton className="h-5 w-48 rounded-full" /> : null}
            </div>
          </div>
          <div className="title-about">
            {media.description ? <Description text={media.description} /> : detailsLoading ? <Skeleton className="h-12 max-w-[620px] rounded-lg" /> : null}
            {actions}
          </div>
        </div>
        <aside className="title-side" aria-label={sideLabel}>{side}</aside>
        {below}
      </div>
    </div>
  )
}

/** A few lines of it. Pressing opens the rest, when there is any. */
function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(false), [long, setLong] = useState(false), words = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    const element = words.current
    if (!element || open) return
    const check = () => setLong(element.scrollHeight > element.clientHeight + 2), size = new ResizeObserver(check)
    check()
    size.observe(element)
    return () => size.disconnect()
  }, [open, text])
  return (
    <div className="title-description" data-open={open || undefined}>
      <p ref={words}>{text}</p>
      {long ? <button type="button" aria-label="Whole description" aria-expanded={open} onClick={() => setOpen(!open)} /> : null}
    </div>
  )
}
