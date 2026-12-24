import { useMemo } from 'react'

import { useSpoilers } from '@/features/media/spoilers'
import type { Programme } from './channels'

/** What a programme may say and show. An episode nobody has seen is only "S1 E2" when Settings → Appearance hides titles. */
export function useSafeProgramme() {
  const { hidesPicture, hidesTitle } = useSpoilers()
  return useMemo(() => ({
    safe: (item: Programme): Programme => item.video && hidesTitle(item.seen) ? { ...item, label: item.label ?? 'Episode', title: undefined } : item,
    /** For `Artwork`. A large one shows the show itself instead of a blur. */
    picture: ({ video, art, seen, media }: Programme, large = false) => {
      const hidden = Boolean(video && art) && art !== media.background && art !== media.poster && hidesPicture(seen), instead = hidden && large && media.background
      return { src: instead || (art ?? media.background), fallback: media.poster, spoiler: hidden && !instead }
    },
  }), [hidesPicture, hidesTitle])
}
