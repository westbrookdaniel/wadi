import { useContext } from 'react'
import { ReleaseContext } from '../catalog/release-feed'
import type { ListItem, MediaPreview } from '@/api/types'

import { buttons } from '@/features/controller/buttons'
import { Artwork } from '@/components/artwork'
import { cn, mediaTypeLabel } from '@/lib/utils'

type CardMedia = MediaPreview | ListItem

export function MediaCard({
  media,
  onOpen,
  action,
  nameOnly = false,
}: {
  media: CardMedia
  onOpen?: () => void
  action?: React.ReactNode
  /** Without the line saying what kind of title it is and from when. */
  nameOnly?: boolean
}) {
  const { counts } = useContext(ReleaseContext)
  const count = counts['name' in media ? media.id : media.media_id] ?? 0
  const title = 'name' in media ? media.name : media.title
  const type = mediaTypeLabel('type' in media ? media.type : media.media_type)
  const poster = media.poster ?? undefined
  const release = 'name' in media ? media.releaseInfo : media.release_info

  return (
    <article ref={buttons(() => ({ save: 'name' in media ? media : { id: media.media_id, type: media.media_type, name: title, poster, releaseInfo: release ?? undefined, raw: media.meta ?? {} } }))} className="media-card-item grid min-w-0 gap-2.5 max-[800px]:gap-1.5">
      <button
        className="relative aspect-[2/3] w-full cursor-pointer overflow-hidden rounded-lg border border-border bg-card text-muted-foreground hover:outline-2 hover:outline-offset-2 hover:outline-ring focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        aria-label={`Open ${title}`}
        type="button"
        onClick={onOpen}
        data-bg-source="catalog"
        data-has-poster={poster ? 'true' : 'false'}
      >
        <Artwork backdropSource="catalog" src={poster} className="size-full" />
        {type === 'Series' && count > 0 && <span aria-label={`${count} new episode${count === 1 ? '' : 's'}`} className="absolute top-2 left-2 rounded-full bg-zinc-800 px-2.5 py-1 text-xs font-semibold text-zinc-100 shadow">+{count}</span>}
      </button>
      <div className="flex min-w-0 justify-between gap-1">
        <div className="min-w-0">
          <h3 className="m-0 max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-[0.95rem] tracking-normal max-[800px]:text-xs">{title}</h3>
          {nameOnly ? null : <p className={cn('mt-1 mb-0 truncate text-[0.82rem] text-muted-foreground max-[800px]:text-[10px]')}>
            {[type, release].filter(Boolean).join(' • ')}
          </p>}
        </div>
        {action}
      </div>
    </article>
  )
}
