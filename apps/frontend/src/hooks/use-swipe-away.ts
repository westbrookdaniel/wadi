import { useRef, type MouseEvent, type PointerEvent } from 'react'
import { pageZoom } from '@/lib/look'

/** Fast enough, in pixels per millisecond, to count as a flick however short it was. */
const FLICK = 0.4
type Drag = { id: number; element: HTMLElement; x: number; y: number; at: number; axis?: 'x' | 'y' }

/**
 * Lets something be thrown away: down for a sheet, sideways for a line in a list, and both for a message.
 * Spread the result on the element that moves, and give it a `touch-action` that leaves those directions alone.
 */
export function useSwipeAway({ sideways = false, down = true, far, onHold, onAway }: {
  sideways?: boolean
  down?: boolean
  /** How many pixels are enough without a flick. */
  far: number
  /** Whether something is held, and by what. */
  onHold?: (held: boolean, pointerType: string) => void
  /** Called while the element is still where it was let go. */
  onAway: (element: HTMLElement, axis: 'x' | 'y', direction: number) => void
}) {
  const drag = useRef<Drag | null>(null), dragged = useRef(false)
  const distance = (event: PointerEvent, { x, y, axis }: Drag) => axis === 'x' ? event.clientX - x : Math.max(0, event.clientY - y)
  const end = (event: PointerEvent) => {
    const held = drag.current
    if (held?.id !== event.pointerId) return
    drag.current = null
    if (held.axis) {
      const { element, axis } = held, moved = distance(event, held), size = Math.abs(moved)
      if (event.type === 'pointerup' && size && (size > far || size / Math.max(1, event.timeStamp - held.at) > FLICK)) {
        onAway(element, axis, Math.sign(moved))
        return
      }
      element.style.transition = 'translate 220ms cubic-bezier(0.22, 1, 0.36, 1)'
      element.style.translate = '0 0'
    }
    onHold?.(false, event.pointerType)
  }
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      // React also sends what happens in a menu opened from here, which is somewhere else on the page.
      if (!event.isPrimary || event.button !== 0 || !event.currentTarget.contains(event.target as Node)) return
      dragged.current = false
      drag.current = { id: event.pointerId, element: event.currentTarget, x: event.clientX, y: event.clientY, at: event.timeStamp }
      onHold?.(true, event.pointerType)
    },
    onPointerMove: (event: PointerEvent) => {
      const held = drag.current
      if (held?.id !== event.pointerId) return
      if (!held.axis) {
        const x = Math.abs(event.clientX - held.x), y = Math.abs(event.clientY - held.y)
        if (Math.max(x, y) < 6) return
        if (!(x > y ? sideways : down)) { drag.current = null; onHold?.(false, event.pointerType); return }
        held.axis = x > y ? 'x' : 'y'
        dragged.current = true
        held.element.setPointerCapture?.(event.pointerId)
      }
      // Written straight to the element, so it stays under the finger without a render per move.
      const moved = distance(event, held) / pageZoom()
      held.element.style.transition = 'none'
      held.element.style.translate = held.axis === 'x' ? `${moved}px 0` : `0 ${moved}px`
    },
    onPointerUp: end,
    onPointerCancel: end,
    // A mouse that leaves before it has dragged anything is let go somewhere else.
    onPointerLeave: () => { if (!drag.current?.axis) drag.current = null },
    // Letting go must not press what is under the finger. A key or a script has no `detail`, and still works.
    onClickCapture: (event: MouseEvent) => { if (dragged.current && event.detail) { event.preventDefault(); event.stopPropagation() } },
  }
}
