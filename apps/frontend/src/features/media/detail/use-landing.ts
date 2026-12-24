import { useEffect, useState } from 'react'

export type Landing = { season: number | null; episodeId?: string }

/**
 * Where a show's page opens. Decided once, when `find` has an answer: what arrives or is ticked later never moves
 * the viewer to another season. It is not waited for much longer than a moment.
 */
export function useLanding(ready: boolean, waiting: boolean, find: () => Landing) {
  const [landing, setLanding] = useState<Landing>(), [late, setLate] = useState(false)
  useEffect(() => {
    if (landing || !ready || !waiting) return
    const timer = setTimeout(() => setLate(true), 800)
    return () => clearTimeout(timer)
  }, [landing, ready, waiting])
  if (landing || !ready || waiting && !late) return landing
  const found = find()
  setLanding(found)
  return found
}
