import { ArrowLeft } from 'lucide-react'

import { Skeleton } from '@/components/ui/skeleton'

import { SourceRowsSkeleton } from './source-list'

/** The shape of a title's page, for a link opened before anything about it is known. */
export function TitlePageSkeleton({ type, onBack }: { type: string; onBack: () => void }) {
  return (
    <div className="title-page" aria-label="Loading media details" role="status">
      <div className="title-hero">
        <div className="title-top">
          <button type="button" className="title-back" aria-label="Back" onClick={onBack}><ArrowLeft aria-hidden="true" /></button>
          <div className="title-head"><Skeleton className="mb-4 h-14 w-[min(420px,80%)] rounded-xl max-[800px]:h-10" /><Skeleton className="h-5 w-48 rounded-full" /></div>
        </div>
        <div className="title-about"><Skeleton className="h-12 max-w-[620px] rounded-lg" /><Skeleton className="mt-6 h-11 w-28 rounded-xl max-[800px]:mt-4" /></div>
      </div>
      <div className="title-side"><div className="title-pane">{type === 'series' ? <EpisodeListSkeleton /> : <><Skeleton className="mx-3 mb-6 h-8 w-32 rounded-xl" /><SourceRowsSkeleton /></>}</div></div>
    </div>
  )
}

export function EpisodeListSkeleton() {
  return (
    <div role="status" aria-label="Loading episodes" className="grid">
      <Skeleton className="mx-3 mb-5 h-9 w-44 rounded-xl" />
      {Array.from({ length: 7 }, (_, index) => (
        <div key={index} className="episode"><div className="episode-main">
          <span className="episode-picture"><Skeleton className="size-full rounded-none" /></span>
          <span className="grid gap-2.5"><Skeleton className="h-4 w-4/5 rounded-full" /><Skeleton className="h-3 w-2/5 rounded-full" /></span>
        </div></div>
      ))}
    </div>
  )
}
