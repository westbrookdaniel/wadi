import { useQuery } from '@tanstack/react-query'
import { Check, X } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import { metaQuery } from '@/api/queries'
import { buttons } from '@/features/controller/buttons'
import type { ContinueWatchingItem, MediaPreview } from '@/api/types'
import { Artwork } from '@/components/artwork'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { mediaPreviewFromMeta } from './media-preview'
import { useContinueActions } from './use-continue-actions'

type OpenMedia = (media: MediaPreview, videoId?: string | null) => void

/** `children` stand in for titles that could not be loaded. */
export function ContinuePanel({ items, onOpen, children }: { items: ContinueWatchingItem[]; onOpen: OpenMedia; children?: ReactNode }) {
  const change = useContinueActions()
  const list = useRef<HTMLUListElement>(null)
  if (!items.length && !children) return null

  // The pressed button is about to disappear, so keep keyboard focus in the list.
  const act = (index: number, input: Parameters<typeof change>[0]) => {
    const rows = [...list.current?.children ?? []]
    const next = rows[index + 1] ?? rows[index - 1]
    next?.querySelector<HTMLButtonElement>(`[data-action="${input.action}"]`)?.focus()
    change(input)
  }

  return <section className="continue-panel" aria-label="Continue Watching">
    <h2 className="text-sm font-medium text-muted-foreground">Continue Watching</h2>
    {children ? <div className="mt-3 [&>[data-slot=alert]]:border-0 [&>[data-slot=alert]]:p-0">{children}</div> : <ul ref={list} className="m-0 mt-3 grid list-none content-start gap-2 overflow-y-auto p-0 pr-1">
      {items.map((item, index) => <ContinueItem key={`${item.media_type}:${item.media_id}:${item.video_id}`} item={item} onOpen={onOpen} onAction={(action, name) => act(index, { item, action, name })} />)}
    </ul>}
  </section>
}

function ContinueItem({ item, onOpen, onAction }: { item: ContinueWatchingItem; onOpen: OpenMedia; onAction: (action: 'watched' | 'dismiss', name: string) => void }) {
  const query = useQuery(metaQuery(item.media_type, item.media_id))
  const media = mediaPreviewFromMeta(item, query.data)
  const loading = !media && query.isFetching
  const episode = episodeNumber(media, item.video_id)
  // A series can have several episodes here, and each button acts on one of them.
  const name = [media?.name ?? 'this title', episode].filter(Boolean).join(' ')
  const progress = item.duration_seconds && item.duration_seconds > 0 ? Math.min(100, item.position_seconds / item.duration_seconds * 100) : 0
  return <li ref={buttons(() => ({ save: media ?? undefined }))} className="flex min-w-0 items-center gap-1 rounded-lg p-1 transition hover:bg-foreground/5">
    <button type="button" disabled={loading} onClick={() => media ? onOpen(media, item.video_id) : void query.refetch()} className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left focus-visible:outline-2 focus-visible:outline-primary" aria-label={media ? `Continue ${name}` : loading ? 'Loading title' : 'Title unavailable, try again'}>
      {loading ? <Skeleton className="h-24 w-16 shrink-0 rounded-md" /> : <Artwork src={media?.poster} className="h-24 w-16 shrink-0 rounded-md" />}
      <span className="block min-w-0 flex-1">
        {loading ? <Skeleton className="h-5 w-3/4 rounded-md" /> : <span className="line-clamp-2 text-sm font-medium">{media?.name ?? 'Title unavailable'}</span>}
        <span className="mt-1.5 block text-xs text-muted-foreground">{episode ? `${episode} · ` : ''}{!media && !loading ? 'Try again' : item.duration_seconds ? `${Math.max(0, Math.ceil((item.duration_seconds - item.position_seconds) / 60))} min left` : 'Ready to continue'}</span>
        <span className="mt-3 block h-1 w-full max-w-48 overflow-hidden rounded-full bg-foreground/10"><span className="block h-full bg-primary" style={{ width: `${progress}%` }} /></span>
      </span>
    </button>
    <span className="flex shrink-0 flex-col gap-1 text-muted-foreground">
      <Button data-action="watched" variant="ghost" size="icon" className="pointer-coarse:size-11" aria-label={`Mark ${name} as watched`} title="Mark as watched" onClick={() => onAction('watched', name)}><Check aria-hidden="true" /></Button>
      <Button data-action="dismiss" variant="ghost" size="icon" className="pointer-coarse:size-11" aria-label={`Remove ${name} from Continue Watching`} title="Remove from Continue Watching" onClick={() => onAction('dismiss', name)}><X aria-hidden="true" /></Button>
    </span>
  </li>
}

function episodeNumber(media: MediaPreview | null, videoId: string | null) {
  const videos = Array.isArray(media?.raw.videos) ? media.raw.videos as ({ id?: unknown; season?: unknown; episode?: unknown; number?: unknown } | null)[] : []
  const video = videoId ? videos.find(value => value?.id === videoId) : undefined
  const number = video?.episode ?? video?.number
  return typeof video?.season === 'number' && typeof number === 'number' ? `S${video.season} E${number}` : ''
}
