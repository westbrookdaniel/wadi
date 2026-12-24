import type { Key } from './buttons'

/** Where the buttons are on every controller with the standard mapping. */
const PLACES: Partial<Record<number, Key>> = { 0: 'a', 1: 'b', 2: 'x', 3: 'y', 4: 'lb', 5: 'rb', 9: 'start', 12: 'up', 13: 'down', 14: 'left', 15: 'right' }
export const DIRECTIONS: readonly Key[] = ['up', 'down', 'left', 'right']
/** A stick has to be pushed this far to count, and let go of this far to count again. One that lies still reports less. */
const PUSHED = .6, LET_GO = .4, SCROLLS = .3

export type Family = 'xbox' | 'playstation' | 'nintendo'
/** Whose names are on the buttons, by what the browser calls the controller. */
export const familyOf = (id: string): Family => /054c|playstation|dual ?(shock|sense)|^wireless controller/i.test(id) ? 'playstation' : /057e|nintendo|switch|joy-?con|^pro controller/i.test(id) ? 'nintendo' : 'xbox'

type State = { held: Set<Key>; still: boolean }
export type Reading = { pressed: { key: Key; id: string }[]; held: Set<Key>; /** How far the right stick is pushed up or down. */ scroll: number; connected: boolean }

/** Reads every controller there is. Whatever is already held, or pushed, when one is first seen has to be let go of first. */
export function createPads() {
  const seen = new Map<number, State>()
  return {
    forget: () => seen.clear(),
    read(): Reading {
      const reading: Reading = { pressed: [], held: new Set(), scroll: 0, connected: false }
      let pads: (Gamepad | null)[] = []
      try { pads = [...navigator.getGamepads()] } catch { /* Not allowed on this page. */ }
      for (const pad of pads) {
        if (!pad?.connected || pad.mapping !== 'standard') continue
        reading.connected = true
        const before = seen.get(pad.index), now = new Set<Key>()
        pad.buttons.forEach((button, index) => { const key = PLACES[index]; if (key && button.pressed) now.add(key) })
        const [x = 0, y = 0, , scroll = 0] = pad.axes, sideways = Math.abs(x) > Math.abs(y), push = sideways ? x : y
        const way: Key = sideways ? push < 0 ? 'left' : 'right' : push < 0 ? 'up' : 'down'
        if (Math.abs(push) > (before?.held.has(way) ? LET_GO : PUSHED)) now.add(way)
        const still = Math.abs(scroll) < SCROLLS
        if (before) {
          for (const key of now) { reading.held.add(key); if (!before.held.has(key)) reading.pressed.push({ key, id: pad.id }) }
          if (before.still && !still) reading.scroll = scroll
        }
        seen.set(pad.index, { held: now, still: still || Boolean(before?.still) })
      }
      for (const index of seen.keys()) if (!pads[index]?.connected) seen.delete(index)
      return reading
    },
  }
}
