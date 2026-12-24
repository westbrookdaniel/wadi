import { pageZoom } from '@/lib/look'

export type Direction = 'up' | 'down' | 'left' | 'right'
export type Box = { left: number; top: number; right: number; bottom: number }

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex="0"], [role^="menuitem"], [role="tab"], [role="radio"], [role="option"][tabindex]'
/** Only one of these can be reached with Tab. The arrow keys do the rest, and so does a controller. */
const ROVING = '[role^="menuitem"], [role="tab"], [role="radio"], [role="option"]'
/** Messages go away by themselves, and Y does what they offer. */
const APART = '[inert], [data-toasts], [data-controller-ui]'

/** What is drawn for an element: a choice may be its label, over an input nobody sees, and a field may have a frame (`data-ring`). */
export const shapeOf = (element: Element) => !(element instanceof HTMLInputElement) ? element
  : (element.getBoundingClientRect().width <= 2 ? element.closest('label') : element.closest('[data-ring]')) ?? element
export function boxOf(element: Element): Box {
  const { left, top, right, bottom } = shapeOf(element).getBoundingClientRect()
  return { left, top, right, bottom }
}
export const middle = ({ left, top, right, bottom }: Box) => ({ x: (left + right) / 2, y: (top + bottom) / 2 })
export const isShown = (element: Element) => element.checkVisibility?.({ visibilityProperty: true }) !== false

function usable(element: HTMLElement) {
  if (element.matches(':disabled, [type="hidden"], [data-disabled]') || element.tabIndex < 0 && !element.matches(ROVING) || element.closest(APART)) return false
  const { width, height } = element.getBoundingClientRect()
  return width > 0 && height > 0 && isShown(element)
}
/** Everything in here the focus can go to, in reading order. */
export const choices = (scope: Element) => [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(usable)

const scrolls = (overflow: string) => overflow === 'auto' || overflow === 'scroll'
/** What scrolls around an element, from the inside out, and whether it stays put when the page scrolls. */
export function around(element: Element, scope?: Element) {
  const scrollers: Element[] = []
  let pinned: Element | undefined
  for (let at = element.parentElement; at && at !== document.body && at !== document.documentElement; at = at.parentElement) {
    const { overflowX, overflowY, position } = getComputedStyle(at)
    if (scrolls(overflowY) && at.scrollHeight > at.clientHeight + 1 || scrolls(overflowX) && at.scrollWidth > at.clientWidth + 1) scrollers.push(at)
    if (position === 'fixed' || position === 'sticky') { pinned = at; if (position === 'fixed') break }
    if (at === scope) break
  }
  return { scrollers, pinned }
}
const isRow = (scroller: Element) => scroller.scrollWidth > scroller.clientWidth + 1 && scrolls(getComputedStyle(scroller).overflowX)

/** Turns every direction into the same one: `near` to `far` is the way to go, `low` to `high` across it. */
const facing = ({ left, top, right, bottom }: Box, direction: Direction) =>
  direction === 'down' ? { near: top, far: bottom, low: left, high: right } : direction === 'up' ? { near: -bottom, far: -top, low: left, high: right }
    : direction === 'right' ? { near: left, far: right, low: top, high: bottom } : { near: -right, far: -left, low: top, high: bottom }

/** The nearest of these in a direction. What lies straight ahead comes before what is closer but to one side. */
export function nearest<T>(from: Box, direction: Direction, among: Iterable<readonly [T, Box]>, onlyAhead = false): T | undefined {
  const start = facing(from, direction), sideways = direction === 'left' || direction === 'right'
  let best: { item: T; ahead: boolean; gap: number; reach: number; score: number } | undefined
  for (const [item, box] of among) {
    const { near, far, low, high } = facing(box, direction)
    // Side by side is not one after the other, even when one of them is a little lower.
    if (near + far <= start.near + start.far || near < start.far - Math.min(far - near, start.far - start.near) / 2) continue
    const ahead = high > start.low + 1 && low < start.high - 1
    if (onlyAhead && !ahead) continue
    const gap = Math.max(0, near - start.far), across = (low + high - start.low - start.high) / 2
    const found = { item, ahead, gap, reach: Math.max(1, far - start.far), score: 13 * gap ** 2 + across ** 2 }
    const beats = (one: typeof found, other: typeof found) => one.ahead && !other.ahead && (sideways || one.gap < other.reach)
    if (!best || beats(found, best) || !beats(best, found) && found.score < best.score) best = found
  }
  return best?.item
}

/** Where to go from here. First within what scrolls around it, then on the page, then anywhere, such as the navigation beside it. */
export function neighbour(from: HTMLElement, direction: Direction, scope: Element) {
  const here = around(from, scope), sideways = direction === 'left' || direction === 'right'
  const all = choices(scope).filter(element => element !== from), boxes = new Map(all.map(element => [element, boxOf(element)]))
  const start = boxOf(from)
  // A button on top of a wider one: they share the space, so that each is beside the other.
  const share = (wide: Box, small: Box) => {
    if (small.left < wide.left - 1 || small.right > wide.right + 1 || small.top < wide.top - 1 || small.bottom > wide.bottom + 1 || small.right - small.left > (wide.right - wide.left) * .6) return wide
    return middle(small).x > middle(wide).x ? { ...wide, right: small.left } : { ...wide, left: small.right }
  }
  const entries = all.map(element => {
    let box = boxes.get(element)!
    for (const other of all) if (other !== element) box = share(box, boxes.get(other)!)
    return [element, share(box, start)] as const
  })
  const own = entries.reduce((box, [element]) => share(box, boxes.get(element)!), start)
  const places = new Map(all.map(element => [element, around(element, scope)]))
  // What is scrolled out of sight somewhere else is not next to anything.
  const inSight = ([element]: readonly [HTMLElement, Box]) => places.get(element)!.scrollers.every(scroller => {
    if (scroller.contains(from)) return true
    const { x, y } = middle(boxes.get(element)!), { left, top, right, bottom } = scroller.getBoundingClientRect()
    return x >= left && x <= right && y >= top && y <= bottom
  })
  for (const scroller of here.scrollers) {
    const found = nearest(own, direction, entries.filter(entry => scroller.contains(entry[0]) && inSight(entry)), sideways)
    if (found) return found
  }
  const seen = entries.filter(inSight), beside = seen.filter(([element]) => places.get(element)!.pinned !== here.pinned)
  return nearest(own, direction, seen.filter(entry => !beside.includes(entry)), sideways)
    // The end of a row is the end, unless there is something beside the page. What is above or below has to be right there, such as the bar on a phone.
    ?? (sideways ? nearest(own, direction, here.scrollers.some(isRow) ? beside : seen) : nearest(own, direction, beside, true))
}

/** What is entered as one, on the item last used in it. */
export function groupsOf(element: Element, scope: Element) {
  const groups: Element[] = around(element, scope).scrollers
  for (let at = element.parentElement; at && at !== scope; at = at.parentElement) if (at.matches('nav, [role="tablist"], [role="radiogroup"]')) groups.push(at)
  return groups
}

export const SECTION = 'section, nav, aside, fieldset'
/** The parts of a page, in reading order, with what can have the focus in each. */
export function sectionsOf(scope: Element) {
  const sections = new Map<Element, HTMLElement[]>()
  for (const element of choices(scope)) {
    const section = element.closest(SECTION), key = section && scope.contains(section) ? section : scope
    sections.set(key, [...sections.get(key) ?? [], element])
  }
  return sections
}

const shift = (from: number, to: number, low: number, high: number) => to - from > high - low || from < low ? from - low : to > high ? to - high : 0
const MARGIN = { x: 24, y: 20 }

/** Scrolls whatever is around an element until all of it is in view above `floor`, with its whole section where that fits. */
export function reveal(element: HTMLElement, floor: number, smooth: boolean) {
  const behavior = smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant'
  const { scrollers, pinned } = around(element), zoom = pageZoom()
  let { left, top, right, bottom } = boxOf(element)
  const move = (scroller: Element, box: Box, view: Box, scale: number) => {
    const style = getComputedStyle(scroller), pad = (side: 'Left' | 'Right' | 'Top' | 'Bottom', least: number) => Math.max((parseFloat(style[`scrollPadding${side}`]) || 0) * scale, least)
    const x = shift(box.left, box.right, view.left + pad('Left', MARGIN.x), view.right - pad('Right', MARGIN.x)), y = shift(box.top, box.bottom, view.top + pad('Top', MARGIN.y), view.bottom - pad('Bottom', MARGIN.y))
    const room = (at: number, by: number, most: number) => Math.min(Math.max(by / scale, -at), most - at)
    const dx = room(scroller.scrollLeft, x, scroller.scrollWidth - scroller.clientWidth), dy = room(scroller.scrollTop, y, scroller.scrollHeight - scroller.clientHeight)
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return
    scroller.scrollBy({ left: dx, top: dy, behavior })
    left -= dx * scale; right -= dx * scale; top -= dy * scale; bottom -= dy * scale
  }
  for (const scroller of scrollers) {
    const view = scroller.getBoundingClientRect()
    move(scroller, { left, top, right, bottom }, { left: view.left, top: view.top, right: view.right, bottom: Math.min(view.bottom, floor) }, zoom)
  }
  const page = document.scrollingElement
  if (!page || pinned && (getComputedStyle(pinned).position === 'fixed' || top >= 0 && bottom <= floor)) return
  const section = element.closest(SECTION)?.getBoundingClientRect(), fits = !pinned && section && section.height < floor - 2 * MARGIN.y && section.top <= top + 1 && section.bottom >= bottom - 1
  move(page, fits ? { left, right, top: section.top, bottom: section.bottom } : { left, top, right, bottom }, { left: 0, top: 0, right: innerWidth, bottom: floor }, 1)
}
