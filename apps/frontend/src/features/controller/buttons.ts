import type { MediaPreview } from '@/api/types'

export type Key = 'a' | 'b' | 'x' | 'y' | 'lb' | 'rb' | 'start' | 'up' | 'down' | 'left' | 'right'
export type Button = { run: () => void; /** Shown at the bottom right. Without one the button works but is not mentioned. */ label?: string }
export type Buttons = Partial<Record<Key, Button | undefined>> & {
  /** The title in here, which X saves to the viewer's list. */
  save?: MediaPreview
  /** Nothing is shown at the bottom right for now. */
  quiet?: boolean
  /** With `data-rest`: lets go of the focus again when nothing has been pressed for a while. */
  drifts?: boolean
}

/** Somebody is using it here: a press, in the window in front. Triggers (6 and 7) don't count, as some never quite rest. */
export const isPressed = (pad: Gamepad) => document.hasFocus() && pad.buttons.some((button, index) => button.pressed && index !== 6 && index !== 7)

const known = new WeakMap<Element, (focused: boolean) => Buttons>()
export const buttonsOf = (element: Element) => known.get(element)

/**
 * A controller moves the real focus between everything that can have it, so a page needs nothing to work with one.
 * This is for a page where a button has another job: `ref={buttons(() => ({ y: { label: 'Controls', run } }))}`.
 * It counts while the focus is inside the element, the innermost first. Two attributes go with it:
 *
 * - `data-lands`: where the focus begins on a page or in a dialog, on an element or around what holds it.
 * - `data-rest`: nothing in here needs the focus, such as a video. The buttons then count without it, and are asked for
 *   with `false`. Anything with `data-lands` that turns up inside still takes it.
 */
export const buttons = (get: (focused: boolean) => Buttons) => (element: Element | null) => {
  if (!element) return
  known.set(element, get)
  return () => { known.delete(element) }
}
