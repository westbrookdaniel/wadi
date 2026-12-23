import type { AutoPlaybackSettings } from '@/store/auto-playback'

const LIMIT_MS = 3 * 60 * 60_000
// Kept outside React because the player is built again for every programme and episode. Wall time also counts sleep.
let lastInput = Date.now()
/** For choices that reach the page some other way. A remote or gamepad arrives as key presses. */
export const noteInput = () => { lastInput = Date.now() }

// A mouse nobody holds still reports moves: in the same place when a window or the page changes, or a pixel off on a bad surface.
let resting = { x: 0, y: 0, at: -Infinity }
function onMove({ screenX: x, screenY: y, timeStamp: at }: PointerEvent) {
  if (at - resting.at > 1000) resting = { x, y, at }
  else if (Math.hypot(x - resting.x, y - resting.y) >= 10) noteInput()
}
if (typeof window !== 'undefined') {
  const listen = <K extends keyof WindowEventMap>(event: K, listener: (event: WindowEventMap[K]) => void) => window.addEventListener(event, listener, { capture: true, passive: true })
  listen('pointermove', onMove)
  listen('pointerdown', noteInput)
  listen('wheel', noteInput)
  // Something leaning on a key or a stick only repeats.
  listen('keydown', event => { if (!event.repeat) noteInput() })
  // Screen readers and voice control press buttons without a pointer or a key. So does the page, but that is not trusted.
  listen('click', event => { if (event.isTrusted) noteInput() })
}

/** Whether to ask before anything starts by itself. `ahead` is how many seconds from now that would be. */
export const shouldAsk = (settings: AutoPlaybackSettings, ahead = 0) => settings.askStillWatching && Date.now() + ahead * 1000 - lastInput >= LIMIT_MS
