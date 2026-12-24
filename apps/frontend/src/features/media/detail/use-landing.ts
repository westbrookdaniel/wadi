import { useEffect, useState } from 'react'

import { reallyMoved } from './really-moved'

export type Landing = { season: number | null; episodeId?: string }

const touches = ['pointerdown', 'pointermove', 'wheel', 'touchmove', 'keydown', 'click', 'focusin']

/**
 * Where a show's page opens. `known` says that everything it depends on is in. Until then the page is only held back
 * for a moment (`waiting`), and then opens on the best guess. That is put right once, when the rest arrives, unless
 * the viewer has begun to use the page: from then on, nothing that arrives or is ticked moves them.
 */
export function useLanding(ready: boolean, waiting: boolean, known: boolean, find: () => Landing) {
  const [landing, setLanding] = useState<Landing & { final: boolean }>(), [late, setLate] = useState(false), [touched, setTouched] = useState(false)
  const held = ready && waiting && !landing, guessed = Boolean(landing && !landing.final)
  useEffect(() => {
    if (!held) return
    const timer = setTimeout(() => setLate(true), 800)
    return () => clearTimeout(timer)
  }, [held])
  useEffect(() => {
    if (!guessed) return
    // Resting on the page is not using it, but moving over the episodes is about to be.
    const touch = (event: Event) => { if (event.type !== 'pointermove' || reallyMoved(event as PointerEvent) && event.target instanceof Element && event.target.closest('.title-side')) setTouched(true) }
    for (const type of touches) window.addEventListener(type, touch, { capture: true, passive: true })
    return () => { for (const type of touches) window.removeEventListener(type, touch, { capture: true }) }
  }, [guessed])
  if (!ready || held && !late || landing && (touched || landing.final || !known)) return landing
  const found = { ...find(), final: known }
  setLanding(found)
  return found
}
