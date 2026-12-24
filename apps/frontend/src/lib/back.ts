import { createBrowserHistory, type AnyRouter, type RouterHistory } from '@tanstack/react-router'

/**
 * Back, for the browser's button and the arrows on screen alike: every step undoes the last thing that opened.
 * Each history entry carries the places behind it, nearest first. The browser keeps that through a reload and never
 * shares it with another tab, so a link opened from outside has none.
 */
type State = { trail?: string[]; __TSR_index?: number; __N?: boolean } | null
const trail = () => (window.history.state as State)?.trail ?? []

/** What opens over a page without leaving it. The rest of the search only says how the page looks. */
const layers = ['playback', 'episode', 'slots', 'add']
function placeOf(href: string) {
  const { pathname, searchParams } = new URL(href, window.location.origin)
  return `${pathname}?${layers.filter(layer => searchParams.has(layer))}`
}
const pathOf = (place: string) => place.split('?')[0]

/** On the way to an entry behind this one, asked for by an arrow. */
let leaving = false

/** Goes back to `href` if that is what this page was opened over, past anything opened on the page since. Otherwise it takes this page's place. */
export function leave(router: AnyRouter, href: string, options: { resetScroll?: boolean } = {}) {
  // Pressed twice.
  if (leaving) return
  router.history.flush()
  const behind = trail(), here = window.location.pathname, to = placeOf(href)
  const other = behind.findIndex(place => pathOf(place) !== here), under = other < 0 ? behind.length : other
  const found = behind.slice(0, under + 1).indexOf(to)
  const replace = () => void router.navigate({ href, replace: true, ...options })
  if (found < 0 && (!under || pathOf(to) === here)) { replace(); return }
  leaving = true
  if (found < 0) { const stop = router.history.subscribe(() => { stop(); replace() }) }
  router.history.go(found < 0 ? -under : -found - 1)
}

/** A panel, sheet, dialog or menu. All of them close on Escape, the topmost first. */
const openPanel = () => document.querySelector('[role="dialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"]')
const closePanel = () => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))

/** The browser's history, for the router. There is none while the frame is drawn ahead. */
export function openHistory(): RouterHistory | undefined {
  if (typeof window === 'undefined') return undefined
  // Back with a panel open steps forward again and closes the panel, so panels need no entries of their own.
  // Listeners on the window run in the order they were added. This one has to come before the router's own.
  let returning = false
  window.addEventListener('popstate', event => {
    const here = history.location.state.__TSR_index, index = (event.state as State)?.__TSR_index
    const returned = returning && index === here, asked = leaving
    returning = leaving = false
    if (returned) closePanel()
    else if (!asked && index === here - 1 && openPanel()) { returning = true; window.history.go(1) }
    else return
    event.stopImmediatePropagation()
  })

  const history = createBrowserHistory(), { push, replace } = history, { pushState, replaceState } = window.history
  history.push = (href, ...rest) => {
    // Changes made together are joined into one, which would lose the first.
    history.flush()
    ;(href === history.location.href ? replace : push)(href, ...rest)
  }
  window.history.pushState = (state: State, title, url) => pushState({ ...state, trail: [placeOf(window.location.href), ...trail()].slice(0, 12) }, title, url)
  window.history.replaceState = (state: State, title, url) => {
    // Next writes its own state over the entry a page was loaded on, but only this router moves between pages here.
    if (!state?.__N) replaceState({ ...state, trail: trail() }, title, url)
  }
  return history
}
