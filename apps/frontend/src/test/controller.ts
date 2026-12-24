import { act } from '@testing-library/react'
import { vi } from 'vitest'

import type { Key } from '@/features/controller/buttons'

const PLACES: Record<Key, number> = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, start: 9, up: 12, down: 13, left: 14, right: 15 }
const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex="0"], [role="menuitem"]'

/** A controller, and a place on the page for everything, which jsdom leaves out: one under the other, unless `data-at="left top width height"` says where. */
export function fakeController(id = 'Xbox Wireless Controller', rest: Partial<Gamepad> = {}) {
  let reads = 0
  const make = (id: string, index: number, rest: Partial<Gamepad> = {}) => ({ id, index, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })), ...rest }) as unknown as Omit<Gamepad, 'axes' | 'buttons' | 'connected'> & { axes: number[]; buttons: { pressed: boolean }[]; connected: boolean }
  const pads = [make(id, 0, rest)]
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => { reads++; return pads.map(pad => pad.connected ? pad : null) } })
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const [left, top, width, height] = this.getAttribute('data-at')?.split(' ').map(Number) ?? (this.matches(FOCUSABLE) ? [0, 40 * [...document.querySelectorAll(FOCUSABLE)].indexOf(this) % 700, 200, 30] : [0, 0, innerWidth, innerHeight])
    return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }
  })
  const read = (times = 2) => act(async () => { const from = reads; await vi.waitFor(() => { if (reads < from + times) throw new Error('nobody reads the controller') }, { timeout: 1000, interval: 4 }) })
  const wait = (ms: number) => act(() => new Promise(done => setTimeout(done, ms)))
  return {
    pads, read, wait, reads: () => reads, add: (id: string, rest?: Partial<Gamepad>) => { const pad = make(id, pads.length, rest); pads.push(pad); return pad },
    connect: () => act(async () => { pads[0].connected = true; window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: pads[0] })) }),
    async hold(key: Key, on = true, pad = pads[0]) { pad.buttons[PLACES[key]].pressed = on; await read() },
    async press(...keys: Key[]) { for (const key of keys) { await this.hold(key); await this.hold(key, false) } },
    restore() { Reflect.deleteProperty(navigator, 'getGamepads') },
  }
}
/** What is said at the bottom right: `A Open`. */
export const hints = () => [...document.querySelectorAll('.pad-bar span')].map(hint => `${[...hint.querySelectorAll('kbd')].map(key => key.textContent || key.dataset.key).join('/')} ${hint.lastChild?.textContent}`)
