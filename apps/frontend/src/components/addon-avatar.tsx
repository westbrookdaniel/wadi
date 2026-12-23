import { useState } from 'react'
import type { AddonManifest } from '@/api/types'
import { cn } from '@/lib/utils'

/** An addon's own logo. Its first letter stands in until that has loaded, and stays when it has none. */
export function AddonAvatar({ manifest, sourceUrl, fallback, className }: {
  manifest?: AddonManifest
  sourceUrl?: string
  fallback: string
  className?: string
}) {
  const [image, setImage] = useState<{ src: string; state: 'loaded' | 'failed' } | null>(null)
  const src = addonImageSrc(manifest, sourceUrl)
  const state = image?.src === src ? image?.state : undefined
  return (
    <span aria-hidden="true" className={cn('addon-avatar size-7 shrink-0 rounded-sm', className)} data-loaded={state === 'loaded' || undefined} style={{ '--addon-hue': hue(fallback) } as React.CSSProperties}>
      {state === 'loaded' ? null : fallback.trim().slice(0, 1) || '?'}
      {src && state !== 'failed' ? <img key={src} src={src} alt="" decoding="async" onError={() => setImage({ src, state: 'failed' })}
        onLoad={event => setImage({ src, state: event.currentTarget.naturalWidth > 0 ? 'loaded' : 'failed' })} /> : null}
    </span>
  )
}

/** The same colour for an addon every time. */
const hue = (name: string) => [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 360, 7)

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
