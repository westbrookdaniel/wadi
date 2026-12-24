import { useCallback, useSyncExternalStore } from 'react'
import { zoomedQuery } from '@/lib/look'

const matches = (query: string) => window.matchMedia?.(zoomedQuery(query))?.matches ?? false

export function useMediaQuery(query: string) {
  const subscribe = useCallback((changed: () => void) => {
    const media = window.matchMedia?.(query)
    media?.addEventListener('change', changed)
    // Another size moves the widths in the query itself.
    window.addEventListener('resize', changed)
    return () => { media?.removeEventListener('change', changed); window.removeEventListener('resize', changed) }
  }, [query])
  return useSyncExternalStore(subscribe, () => matches(query), () => false)
}
/** Where the navigation moves to the bottom of the screen. */
export const useIsPhone = () => useMediaQuery('(max-width: 800px)')
/** Where index.css puts the player's sources on the bottom of the screen instead of the side. */
export const useSourcesBelow = () => useMediaQuery('(max-width: 800px) and (orientation: portrait)')
