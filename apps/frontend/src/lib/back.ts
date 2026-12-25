import { createBrowserHistory, type AnyRouter, type RouterHistory } from '@tanstack/react-router'

import { discardThen, hasUnsaved } from './unsaved'

/**
 * Back, for the browser's button and the arrows on screen alike: every step undoes the last thing that opened.
 * Each history entry carries the places behind it, nearest first. The browser keeps that through a reload and never
 * shares it with another tab, so a link opened from outside has none.
 */
type State = { trail?: string[]; __TSR_index?: number; __N?: boolean } | null
const entry = () => window.history.state as State
const trail = () => entry()?.trail ?? []
/** Entries without our state, such as one a hash link made, count as the first. The router does the same. */
const indexOf = (state: State) => state?.__TSR_index || 0

/** What opens over a page without leaving it. The rest of the search only says how the page looks. */
const layers = ['playback', 'episode', 'slots', 'add']
export function placeOf(href: string) {
  const { pathname, searchParams } = new URL(href, window.location.origin)
  return `${pathname}?${layers.filter(layer => searchParams.has(layer))}`
}
/** Whether there is a page of ours behind this one. */
export const hasBehind = () => trail().length > 0
const pathOf = (place: string) => place.split('?')[0]
const samePage = (a: string, b: string) => pathOf(placeOf(a)) === pathOf(placeOf(b))

/** Set on the way to an entry behind this one, asked for by an arrow. */
let leaving: ReturnType<typeof setTimeout> | undefined

/** Goes back to `href` if that is what this page was opened over, past anything opened on the page since. Otherwise it takes this page's place. Whoever calls it has asked about unsaved work. */
export function leave(router: AnyRouter, href: string, options: { resetScroll?: boolean } = {}) {
  // Pressed twice.
  if (leaving) return
  router.history.flush()
  const behind = trail(), here = window.location.pathname, to = placeOf(href)
  const other = behind.findIndex(place => pathOf(place) !== here), under = other < 0 ? behind.length : other
  const found = behind.slice(0, under + 1).indexOf(to)
  const replace = () => void router.navigate({ href, replace: true, ignoreBlocker: true, ...options })
  if (found < 0 && (!under || pathOf(to) === here)) { replace(); return }
  const from = router.history.location, stop = found < 0 ? router.history.subscribe(() => { stop?.(); replace() }) : undefined
  router.history.go(found < 0 ? -under : -found - 1)
  // The browser forgets the oldest entries of a long visit, and going to one of those does nothing at all.
  leaving = setTimeout(() => { leaving = undefined; stop?.(); if (router.history.location === from) replace() }, 500)
}

/** A panel, sheet, dialog or menu. All of them close on Escape, the topmost first. */
export const openPanel = () => document.querySelector('[role="dialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"]')
export const closePanel = () => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))

/** The browser's history, for the router. There is none while the frame is drawn ahead. */
export function openHistory(): RouterHistory | undefined {
  if (typeof window === 'undefined') return undefined
  // Back with a panel open steps forward again and closes the panel, so panels need no entries of their own.
  // Moving off unsaved work returns to it too, and asks there. The router's own blocker always returns by one step forward, which is wrong for Forward and for longer ways.
  let returning: { timer: ReturnType<typeof setTimeout>; arrived: () => void } | undefined
  const stepBack = (steps: number, from: number, arrived: () => void) => {
    window.history.go(steps)
    // Another press at the same moment can make the browser drop this step, which would leave the page beside its address.
    returning = { arrived, timer: setTimeout(() => { returning = undefined; if (indexOf(entry()) === from) stepBack(steps, from, arrived) }, 300) }
  }
  // Listeners on the window run in the order they were added. This one has to come before the router's own.
  window.addEventListener('popstate', event => {
    const here = indexOf(history.location.state), index = indexOf(event.state as State)
    const returned = index === here ? returning : undefined, asked = leaving
    clearTimeout(returning?.timer); clearTimeout(leaving); returning = leaving = undefined
    if (returned) returned.arrived()
    // It may have closed by itself meanwhile, and Escape would then be for the page.
    else if (!asked && index === here - 1 && openPanel()) stepBack(1, index, () => { if (openPanel()) closePanel() })
    else if (!asked && index !== here && hasUnsaved() && !samePage(window.location.href, history.location.href)) stepBack(here - index, index, () => discardThen(() => {
      leaving = setTimeout(() => { leaving = undefined }, 500)
      window.history.go(index - here)
    }))
    else return
    event.stopImmediatePropagation()
  })

  // An entry kept from an older version of Wadi has no place in the router's count, and neither would any after it.
  if (!Number.isFinite(entry()?.__TSR_index)) window.history.replaceState(null, '')
  const history = createBrowserHistory(), { push, replace } = history, { pushState, replaceState } = window.history
  const asking = (move: typeof push): typeof push => (href, state, options) => discardThen(() => move(href, state, options), hasUnsaved() && !options?.ignoreBlocker && !samePage(href, history.location.href))
  history.replace = asking(replace)
  history.push = asking((href, ...rest) => {
    // Changes made together are joined into one, which would lose the first.
    history.flush()
    ;(href === history.location.href ? replace : push)(href, ...rest)
  })
  window.history.pushState = (state: State, title, url) => pushState({ ...state, trail: [placeOf(window.location.href), ...trail()].slice(0, 12) }, title, url)
  window.history.replaceState = (state: State, title, url) => {
    // Next writes its own state over the entry a page was loaded on, but only this router moves between pages here.
    if (!state?.__N) replaceState({ ...state, trail: trail() }, title, url)
  }
  return history
}
