import { RevealedImage } from '@/components/revealed-image'
import { Film } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/lib/utils'

type ArtworkProps = {
  src?: string
  /** Shown when `src` is missing or cannot be loaded. */
  fallback?: string
  alt?: string
  className?: string
  eager?: boolean
  backdropSource?: 'catalog'
  /** Blurs `src` until nothing in it can be made out, and says nothing about it. See features/media/spoilers.ts. */
  spoiler?: boolean
}

export function Artwork({ src, fallback, alt = '', className, eager = false, backdropSource, spoiler = false }: ArtworkProps) {
  const [failed, setFailed] = useState<string[]>([])
  const shown = [src, fallback].find(source => source && !failed.includes(source))
  const hidden = spoiler && shown === src
  return (
    <div className={cn('artwork relative overflow-hidden bg-card', className)} data-spoiler={hidden || undefined}>
      {shown ? (
        <RevealedImage
          src={shown}
          alt={hidden ? '' : alt}
          className="size-full object-cover"
          data-bg-source={backdropSource}
          loading={eager ? 'eager' : 'lazy'}
          onError={() => setFailed([...failed, shown].slice(-2))}
        />
      ) : (
        <div className="artwork-fallback absolute inset-0 grid place-items-center" role="img" aria-label={alt ? `${alt}, artwork unavailable` : 'Artwork unavailable'}>
          <Film className="absolute size-20 text-foreground/5 blur-md" aria-hidden="true" />
          <Film className="size-10 text-foreground/25" strokeWidth={1} aria-hidden="true" />
        </div>
      )}
    </div>
  )
}
