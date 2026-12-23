import { useState } from 'react'
import type { AddonManifest } from '@/api/types'
import { RevealedImage } from '@/components/revealed-image'
import { cn } from '@/lib/utils'

/** An addon's own logo, or its first letter when it has none or it fails to load. */
export function AddonAvatar({ manifest, sourceUrl, fallback, className }: {
  manifest?: AddonManifest
  sourceUrl?: string
  fallback: string
  className?: string
}) {
  const [failedSource, setFailedSource] = useState<string | null>(null)
  const src = addonImageSrc(manifest, sourceUrl)
  return src && src !== failedSource ? (
    <RevealedImage
      src={src}
      alt=""
      className={cn('size-7 shrink-0 rounded-sm object-cover', className)}
      onError={() => setFailedSource(src)}
    />
  ) : (
    <span aria-hidden="true" className={cn('grid size-7 shrink-0 place-items-center rounded-sm bg-muted text-[0.6rem] uppercase tracking-wide text-muted-foreground', className)}>
      {fallback.slice(0, 1)}
    </span>
  )
}

function addonImageSrc(manifest?: AddonManifest, sourceUrl?: string) {
  for (const image of [manifest?.logo, manifest?.icon]) {
    if (typeof image === 'string' && image.trim()) return image
  }
  try {
    const parsed = new URL(sourceUrl ?? '')
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? `${parsed.origin}/favicon.ico` : null
  } catch {
    return null
  }
}
