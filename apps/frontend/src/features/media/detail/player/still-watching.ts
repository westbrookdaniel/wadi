import type { AutoPlaybackSettings } from '@/store/auto-playback'

const LIMIT_MS = 3 * 60 * 60_000
// Kept outside React because the player is built again for every programme and episode. Wall time also counts sleep.
let lastInput = Date.now()
/** For choices that reach the page some other way. A remote or gamepad arrives as key presses. */
export const noteInput = () => { lastInput = Date.now() }
if (typeof window !== 'undefined') for (const event of ['pointerdown', 'pointermove', 'keydown', 'wheel']) window.addEventListener(event, noteInput, { capture: true, passive: true })

/** Whether to ask before anything starts by itself. `ahead` is how many seconds from now that would be. */
export const shouldAsk = (settings: AutoPlaybackSettings, ahead = 0) => settings.askStillWatching && Date.now() + ahead * 1000 - lastInput >= LIMIT_MS
