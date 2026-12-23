import { useCallback, useSyncExternalStore } from 'react'

export function useMediaQuery(query: string) {
  const subscribe = useCallback((changed: () => void) => {
    const media = window.matchMedia?.(query)
    media?.addEventListener('change', changed)
    return () => media?.removeEventListener('change', changed)
  }, [query])
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(query)?.matches ?? false, () => false)
}
/** Where the navigation moves to the bottom of the screen. */
export const useIsPhone = () => useMediaQuery('(max-width: 800px)')
/** Where index.css puts the player's sources on the bottom of the screen instead of the side. */
export const useSourcesBelow = () => useMediaQuery('(max-width: 800px) and (orientation: portrait)')
