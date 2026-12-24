import { closePanel, hasBehind, openPanel, placeOf } from '@/lib/back'
import { pageZoom } from '@/lib/look'
import { dismissToast, useToastStore } from '@/components/ui/toast-context'
import { noteInput } from '@/features/media/detail/player/still-watching'
import { buttonsOf, isPressed, type Button, type Buttons, type Key } from './buttons'
import { between, boxOf, choices, CLOSING, groupsOf, isShown, middle, nearest, neighbour, reveal, SECTION, sectionsOf, shapeOf, type Box, type Direction } from './geometry'
import { createPads, DIRECTIONS, familyOf, type Family } from './pads'
import { saveButton } from './save'
import { caretOf, erase, isField, moveCaret, setValue, type, type Field } from './typing'

const REPEAT_AFTER = 420, REPEAT_EVERY = 110, LOOK_EVERY = 100
/** What turns up by itself is not pressed by a thumb that was on its way to something else. */
const SURPRISES = 500
/** Keys and mouse moves this soon after the controller come from the controller too, unless it is only held for very long. */
const ECHOES = 300, HELD_FOR = 5000
/** How long something better than what took the focus on a new page may still take its place. */
const SETTLES = 4000
const DRIFTS_AFTER = 6000

export type Hint = { keys: Key[]; label: string }
/** Drawn by the controller itself, over the page. The focus stays on the field, so that what needs it there keeps working. */
export type Panel = { kind: 'keyboard'; field: Field; value: string; caret: number; numbers: boolean } | { kind: 'choices'; field: HTMLSelectElement }
export type Shown = { awake: boolean; family: Family; hints: Hint[]; panel?: Panel; /** On a dark page of its own, such as the player, whatever the theme is. */ dark: boolean; /** Over a dialog or a menu, not the page. */ over: boolean; /** What has the focus could not be scrolled out from under the hints. They make room, on the other side if they have to. */ clear?: 'here' | 'aside'; /** Room for the bar of a phone, under them. */ lift: number }

type Place = { element: HTMLElement; box: Box; group: Element | null }
type Memory = { label: string; nth: number }

const labelOf = (element: Element) => (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 80)
const isBack = (element: Element) => /^(← ?)?Back\b(?! to live)/.test(labelOf(element))
const describe = (element: HTMLElement, all: HTMLElement[]): Memory => { const label = labelOf(element); return { label, nth: all.filter(other => labelOf(other) === label).indexOf(element) } }

export function createEngine(draw: (shown: Shown) => void, ring: () => HTMLElement | null, panelBox: () => HTMLElement | null) {
  const pads = createPads(), root = document.documentElement
  let frame = 0, awake = false, sending = false, family: Family = 'xbox', panel: Panel | undefined, cell: HTMLElement | undefined
  let repeating: { key: Key; at: number } | undefined, pressedAt = -Infinity, startedAt = 0, takenAt = -Infinity, lookAt = 0, before = 0, scrolledAt = 0, looseView = false
  /** Where the focus was in each dialog and on the page, and in each row. */
  let last = new WeakMap<Element, Place>()
  const rows = new WeakMap<Element, HTMLElement>(), pages = new Map<string, Memory>(), taken = new WeakSet<Element>()
  let landing = { page: '', scope: undefined as Element | undefined, since: 0, level: 0 }
  let shown = '', ringed: HTMLElement | undefined, borrowed: { field: Field; mode: string | null } | undefined

  // Where things are

  const scopeNow = () => [...document.querySelectorAll('[role="dialog"][data-state="open"], [role="alertdialog"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"]')].filter(isShown).at(-1) ?? document.body
  const focusedIn = (scope: Element) => {
    const element = document.activeElement
    return element instanceof HTMLElement && element !== scope && scope.contains(element) && (element.tabIndex >= 0 || element.matches('[role]:not([role="dialog"])')) && !element.matches(':disabled') && !element.closest(`[inert], [data-toasts], ${CLOSING}`) ? element : undefined
  }
  const restIn = (scope: Element) => scope === document.body ? [...document.querySelectorAll('[data-rest]')].findLast(element => isShown(element) && !element.closest('[inert]')) : undefined
  const pageNow = () => `${(window.history.state as { __TSR_index?: number } | null)?.__TSR_index ?? 0} ${placeOf(window.location.href)}`
  const bar = () => parseFloat(getComputedStyle(root).getPropertyValue('--hint-bar')) * Number(root.style.zoom || 1) || 0
  /** How much of the bottom of the window the navigation takes, on a phone. */
  const lift = () => { const at = document.querySelector('.app-navigation')?.getBoundingClientRect(); return at && at.top > 0 && at.width > innerWidth * .9 ? innerHeight - at.top : 0 }
  /** Of the bottom of the window, by the keyboard and the hints under it. */
  let typing = 0
  const roomFor = (element: Element, scope = scopeNow()) => between(element, scope, { top: 0, bottom: innerHeight - (typing || bar() + (scope === document.body && !element.closest('.app-navigation') ? lift() : 0)) })

  // Moving

  const send = (element: Element, key: string) => {
    sending = true
    try { return element.dispatchEvent(new KeyboardEvent('keydown', { key, code: key === ' ' ? 'Space' : key, bubbles: true, cancelable: true })) } finally { sending = false }
  }
  const giveBack = () => {
    if (!borrowed) return
    const { field, mode } = borrowed
    borrowed = undefined
    if (mode === null) field.removeAttribute('inputmode'); else field.setAttribute('inputmode', mode)
  }
  function focus(element: HTMLElement, smooth = true) {
    if (borrowed?.field !== element) giveBack()
    // A phone would bring up its own keyboard for every field on the way.
    if (isField(element) && !borrowed) { borrowed = { field: element, mode: element.getAttribute('inputmode') }; element.setAttribute('inputmode', 'none') }
    element.focus({ preventScroll: true })
    looseView = false
    const scope = scopeNow()
    note(element, scope)
    reveal(element, roomFor(element, scope), smooth)
    scrolledAt = performance.now()
  }
  function note(element: HTMLElement, scope: Element) {
    last.set(scope, { element, box: boxOf(element), group: element.closest('ul, [role="group"], section') })
    for (const group of [...groupsOf(element, scope), element.closest(SECTION)]) if (group) rows.set(group, element)
  }
  /** A row, a list or a set of tabs is entered on the item last used in it, or the one it says is current. */
  function entered(target: HTMLElement, from: Element | undefined, scope: Element) {
    if (target instanceof HTMLInputElement && target.type === 'radio') {
      const set = choices(scope).filter(element => element instanceof HTMLInputElement && element.type === 'radio' && element.name === target.name)
      return set.find(element => !set.includes(from as HTMLElement) && element.matches(':checked')) ?? target
    }
    const group = groupsOf(target, scope).filter(element => !from || !element.contains(from)).at(-1)
    if (!group) return target
    const usual = choices(group), kept = rows.get(group), marked = '[aria-current]:not([aria-current="false"]), [aria-selected="true"], [aria-checked="true"]'
    return usual.find(element => element.matches('nav.app-navigation *, .app-navigation *') && element.matches(marked)) ?? usual.find(element => element === kept && !element.closest('[role="tablist"], [role="radiogroup"]')) ?? usual.find(element => element.matches(marked)) ?? target
  }
  function move(direction: Direction, from: HTMLElement, scope: Element, smooth: boolean) {
    // The right stick may have taken it out of sight. It carries on from what is there now.
    if (looseView && !inView(from)) { const seen = choices(scope).find(element => inView(element) && !element.closest('.app-navigation')); if (seen) { focus(seen); return } }
    // Out of the navigation, back to where the page was left.
    const navigation = from.closest('.app-navigation'), away = navigation && (navigation.clientWidth > navigation.clientHeight ? 'up' : 'right')
    const left = direction === away ? lastOnPage : undefined
    const target = left?.isConnected && inView(left) ? left : neighbour(from, direction, scope)
    if (target) focus(target === left ? target : entered(target, from, scope), smooth)
  }
  let lastOnPage: HTMLElement | undefined
  const inView = (element: Element) => {
    const { top, bottom, left, right } = boxOf(element), room = roomFor(element), tall = bottom - top > room.bottom - room.top
    return bottom > room.top && top < room.bottom && right > 0 && left < innerWidth && (tall || top >= room.top - 1 && bottom <= room.bottom + 1)
  }

  /** Finds the focus a place when it has none. A better one may still turn up while a page loads. */
  function land(now: number, scope: Element, current?: HTMLElement) {
    const { level, since } = landing
    const all = choices(scope), page = scope === document.body, was = last.get(scope)
    const main = page ? all.filter(element => !element.closest('.app-navigation')) : all
    const to = (element: HTMLElement | undefined, reached: number) => {
      if (!element || reached <= level && current) return false
      landing.level = reached
      if (element !== current) focus(element, false)
      return true
    }
    if (!current && was) {
      // What had it is back, or still there behind a dialog that closed.
      if (all.includes(was.element) && to(was.element, 5)) return
      // It is gone: what is now nearest to it takes over, on the same list if that is still there.
      const { x, y } = middle(was.box), near = (list: HTMLElement[]) => list.map(element => { const at = middle(boxOf(element)); return { element, far: Math.hypot(at.x - x, at.y - y) } }).sort((one, other) => one.far - other.far)[0]?.element
      const group = was.group?.isConnected && scope.contains(was.group) ? main.filter(element => was.group!.contains(element)) : []
      if (to(near(group.length ? group : main), 5)) return
    }
    const wanted = page ? pages.get(landing.page) : undefined
    if (wanted) { const same = all.filter(element => labelOf(element) === wanted.label); if (to(same[wanted.nth] ?? same[0], 4)) return }
    const lands = main.filter(element => element.closest('[data-lands]')), marked = '[aria-current]:not([aria-current="false"])'
    if (to(lands.find(element => element.matches(marked)) ?? lands[0], 3)) return
    if (to(page ? undefined : all.find(element => element.matches('[role^="menuitem"][aria-checked="true"], [role="option"][aria-selected="true"]')), 3)) return
    if (to(main.find(element => element.matches(marked)), 2)) return
    if (to(main.find(element => !isBack(element) && !element.closest('[data-slot="dialog-close"], [data-slot="dialog-handle"]') && (!page || inView(element))), 2)) return
    if (now - since > 700) to(main[0] ?? all[0], 1)
  }

  // What the buttons do

  function regionButtons(focused: HTMLElement | undefined, rest: Element | undefined): Buttons {
    const all: Buttons = {}
    for (let at: Element | null = focused ?? rest ?? null; at; at = at.parentElement) {
      const own = buttonsOf(at)?.(Boolean(focused))
      if (own) for (const [key, value] of Object.entries(own)) if (value !== undefined && !(key in all)) Object.assign(all, { [key]: value })
    }
    // Between the answers to a question over a film. With only one, left and right still belong to the film.
    const asked = focused?.closest('[data-rest] [data-lands]')
    if (asked && choices(asked).length > 1) { delete all.left; delete all.right }
    return all
  }
  const isDragged = (element: Element | undefined) => Boolean(element?.matches('[aria-roledescription="sortable"][aria-pressed="true"]'))
  const slides = (element: Element | undefined) => Boolean(element?.matches('[role="slider"], input[type="range"]'))
  const suggests = (element: Element | undefined) => Boolean(element?.matches('[role="combobox"][aria-expanded="true"][aria-activedescendant]'))

  function openChoices(field: HTMLSelectElement) { panel = { kind: 'choices', field }; cell = undefined }
  function openKeyboard(field: Field) { panel = { kind: 'keyboard', field, value: field.value, caret: caretOf(field)[1], numbers: field.type === 'number' || /numeric|decimal|tel/.test(borrowed?.mode ?? field.type) }; cell = undefined }
  function closeOwn() { panel = undefined; cell = undefined; makeRoom() }
  /** The page moves up for the keyboard, so that the field stays in sight. */
  function makeRoom() {
    const box = panel?.kind === 'keyboard' ? panelBox()?.getBoundingClientRect() : undefined, covered = box ? innerHeight - box.top : 0
    if (covered === typing) return
    typing = covered
    root.toggleAttribute('data-typing', typing > 0)
    if (typing) root.style.setProperty('--typing', `${typing / pageZoom()}px`); else root.style.removeProperty('--typing')
  }

  function press(element: HTMLElement, scope: Element) {
    const page = scope === document.body ? element : last.get(document.body)?.element
    if (page?.isConnected) pages.set(pageNow(), describe(page, choices(document.body)))
    if (isField(element)) { if (!suggests(element) || send(element, 'Enter')) { focus(element); openKeyboard(element) } }
    else if (element instanceof HTMLSelectElement) openChoices(element)
    // As Enter does, so that what opens or chooses on a key does too.
    else if (send(element, element.matches('[role="option"]') ? ' ' : 'Enter')) element.click()
  }
  const backButton = () => choices(document.querySelector('main') ?? document.body).find(isBack)
  function back() {
    if (openPanel()) { sending = true; try { closePanel() } finally { sending = false } }
    else if (hasBehind()) window.history.back()
    else backButton()?.click()
  }
  function tabsAround(focused: HTMLElement | undefined, scope: Element) {
    const linked = focused?.closest('[role="tabpanel"]')?.getAttribute('aria-labelledby')
    const list = focused?.closest('[role="tablist"]') ?? (linked ? document.getElementById(linked)?.closest('[role="tablist"]') : undefined) ?? (scope === document.body ? undefined : scope.querySelector('[role="tablist"]'))
    const tabs = list && scope.contains(list) ? choices(list).filter(element => element.matches('[role="tab"]')) : []
    return tabs.length > 1 ? tabs : undefined
  }
  function jump(step: number, focused: HTMLElement | undefined, scope: Element) {
    const tabs = tabsAround(focused, scope)
    if (tabs) {
      const tab = tabs[tabs.findIndex(element => element.getAttribute('aria-selected') === 'true') + step]
      if (tab) { focus(tab); if (tab.getAttribute('aria-selected') !== 'true') press(tab, scope) }
      return
    }
    const sections = [...sectionsOf(scope)], section = focused?.closest(SECTION) ?? scope
    const next = sections[sections.findIndex(([element]) => element === (scope.contains(section) ? section : scope)) + step]
    if (!next) return
    const [element, items] = next, listed = items.find(item => item.closest('article')), kept = items.find(item => item === rows.get(element) || groupsOf(item, scope).some(group => rows.get(group) === item))
    focus(kept ?? items.find(item => item.matches('[aria-current]:not([aria-current="false"]), [aria-selected="true"]')) ?? listed ?? items[0])
  }
  const offered = () => useToastStore.getState().items.findLast(item => item.action)

  function step(element: HTMLElement, by: number) {
    if (!(element instanceof HTMLInputElement)) { send(element, by < 0 ? 'ArrowLeft' : 'ArrowRight'); return }
    const old = element.value
    if (by < 0) element.stepDown(); else element.stepUp()
    const value = element.value
    element.value = old
    if (value !== old) setValue(element, value)
  }

  function act(key: Key, repeat: boolean) {
    if (panel) { actInPanel(key, panel); return }
    const scope = scopeNow(), focused = focusedIn(scope), rest = restIn(scope), direction = DIRECTIONS.includes(key) ? key as Direction : undefined
    if (isDragged(focused)) { const sent = direction ? `Arrow${key[0].toUpperCase()}${key.slice(1)}` : { a: 'Enter', b: 'Escape' }[key as 'a' | 'b']; if (sent) send(focused!, sent); return }
    const own = regionButtons(focused, rest), button = own[key]
    if (button) {
      button.run()
      const now = focusedIn(scope)
      if (now && now !== focused) focus(now, !repeat)
      return
    }
    if (direction) {
      if (!focused) { landing.level = 0; landing.since = 0; if (!rest) land(performance.now(), scope) }
      else if (slides(focused) && (direction === 'left' || direction === 'right')) step(focused, direction === 'left' ? -1 : 1)
      else if (!suggests(focused) || direction === 'left' || direction === 'right' || send(focused, direction === 'up' ? 'ArrowUp' : 'ArrowDown')) move(direction, focused, scope, !repeat)
    }
    else if (key === 'a') { if (focused && performance.now() - takenAt > SURPRISES) press(focused, scope) }
    else if (key === 'b') back()
    else if (key === 'x') { if (own.save) saveButton(own.save)?.run() }
    else if (key === 'y') { const item = offered(); if (item) { dismissToast(item.id); item.action?.onClick() } }
    else if (key === 'lb' || key === 'rb') jump(key === 'lb' ? -1 : 1, focused, scope)
  }

  const firstOf = (cells: HTMLElement[]) => cells.find(element => element.hasAttribute('data-first')) ?? cells[0]
  function actInPanel(key: Key, { kind, field }: Panel) {
    const box = panelBox()
    if (key === 'b') closeOwn()
    else if (DIRECTIONS.includes(key)) {
      const cells = [...box?.querySelectorAll<HTMLElement>('button') ?? []], from = cell ?? firstOf(cells)
      const next = from && nearest(boxOf(from), key as Direction, cells.filter(element => element !== from).map(element => [element, boxOf(element)] as const), key === 'left' || key === 'right')
      if (next) { cell = next; next.scrollIntoView?.({ block: 'nearest' }) }
    }
    else if (key === 'a') (cell ?? box?.querySelector<HTMLElement>('[data-first]'))?.click()
    else if (kind === 'keyboard') {
      if (key === 'x') erase(field)
      else if (key === 'y') type(field, ' ')
      else if (key === 'lb' || key === 'rb') moveCaret(field, key === 'lb' ? -1 : 1)
      else if (key === 'start') done(field)
    }
  }
  /** The same as Enter in the field. One that takes words one at a time stays open for the next. */
  function done(field: Field) { if (send(field, 'Enter')) closeOwn() }

  // What is shown

  const nameOf = (element: HTMLElement) => {
    if (isDragged(element)) return 'Drop'
    if (element.matches('[aria-roledescription="sortable"]')) return 'Move'
    if (isField(element)) return suggests(element) ? 'Add' : 'Type'
    if (element.matches('[role="switch"], [type="checkbox"]')) return (element instanceof HTMLInputElement ? element.checked : element.getAttribute('aria-checked') === 'true') ? 'Turn off' : 'Turn on'
    if (element.matches('[role="tab"], [role="radio"], [type="radio"], [role="option"], [role^="menuitem"]')) return 'Choose'
    if (element.matches('.source-main')) return 'Play'
    const verb = /^(Play|Watch|Skip|Pause|Add|Remove|Clear|Mark|Pin|Show|Edit|Save|Delete|Close)\b/.exec(labelOf(element))
    return verb ? verb[1] : element.matches('select, a[href], [aria-haspopup], nav *, .episode-main') || /^(Open|Continue) /.test(labelOf(element)) ? 'Open' : 'Select'
  }
  function hintsNow(scope: Element, focused: HTMLElement | undefined, rest: Element | undefined): Hint[] {
    if (panel?.kind === 'keyboard') return [{ keys: ['a'], label: 'Type' }, { keys: ['x'], label: 'Delete' }, { keys: ['y'], label: 'Space' }, { keys: ['b'], label: 'Close' }, { keys: ['start'], label: 'Done' }]
    if (panel) return [{ keys: ['a'], label: 'Choose' }, { keys: ['b'], label: 'Close' }]
    if (isDragged(focused)) return [{ keys: ['up', 'down'], label: 'Move' }, { keys: ['a'], label: 'Drop' }, { keys: ['b'], label: 'Cancel' }]
    const own = regionButtons(focused, rest), hints: Hint[] = []
    if (own.quiet) return hints
    const add = (keys: Key[], label: string | undefined) => { if (label) hints.push({ keys, label }) }
    const usual = (key: Key, other?: () => string | undefined) => own[key] ? own[key]?.label : other?.()
    if (focused && slides(focused)) add(['left', 'right'], 'Adjust')
    else { add(['up', 'down'], own.up?.label); add(['left', 'right'], own.left?.label); add(['a'], usual('a', () => focused && nameOf(focused))) }
    add(['x'], usual('x', () => own.save && saveButton(own.save)?.label))
    add(['y'], usual('y', () => offered()?.action?.label))
    add(['b'], usual('b', () => openPanel() ? 'Close' : hasBehind() || backButton() ? 'Back' : undefined))
    const tabs = tabsAround(focused, scope)
    add(['lb', 'rb'], usual('lb', () => tabs ? 'Tab' : focused && sectionsOf(scope).size > 1 ? 'Section' : undefined))
    return hints
  }

  function show(scope: Element, focused: HTMLElement | undefined, rest: Element | undefined) {
    if (panel?.kind === 'keyboard' && (panel.value !== panel.field.value || panel.caret !== caretOf(panel.field)[1])) panel = { ...panel, value: panel.field.value, caret: caretOf(panel.field)[1] }
    const hints = awake ? hintsNow(scope, focused, rest) : [], themed = (focused ?? rest ?? scope).closest('.dark')
    const next: Shown = { awake, family, hints, panel, dark: Boolean(themed && themed !== root), over: scope !== document.body, lift: awake && scope === document.body && !themed?.matches('[data-rest]') ? Math.round(lift() / pageZoom()) : 0 }
    const at = focused && !panel && !focused.closest('.app-navigation') && boxOf(focused)
    if (at && at.bottom > innerHeight - bar() - lift() + 2) next.clear = middle(at).x > innerWidth / 2 ? 'aside' : 'here'
    const text = JSON.stringify({ ...next, panel: panel && [panel.kind, 'value' in panel && panel.value, 'caret' in panel && panel.caret] })
    if (text !== shown) { shown = text; draw(next) }
  }

  /** Every now and then, and after every press: whether the focus is still somewhere sensible, and what can be done there. */
  function look(now: number) {
    const page = pageNow(), scope = scopeNow()
    const rest = restIn(scope), kind = rest || document.querySelector('[data-rest]') ? 'rest' : ''
    if (root.dataset.controller !== kind) root.dataset.controller = kind
    makeRoom()
    if (page !== landing.page) { last = new WeakMap(); lastOnPage = undefined; closeOwn() }
    if (page !== landing.page || scope !== landing.scope) landing = { page, scope, since: now, level: 0 }
    if (panel && (document.activeElement !== panel.field || panel.field.matches(':disabled'))) closeOwn()
    let focused = focusedIn(scope)
    if (rest && scope === document.body) {
      const takes = choices(rest).find(element => element.closest('[data-lands]'))
      if (takes && !taken.has(takes)) { taken.add(takes); if (!focused) { focus(takes); takenAt = now } }
      else if (focused && now - pressedAt > DRIFTS_AFTER && !focused.closest('[data-lands]') && regionButtons(focused, rest).drifts) focused.blur()
    }
    else if (!focused) land(now, scope)
    else {
      // The app put it here. Only somewhere that asks for it is better.
      landing.level ||= 2
      if (landing.level < 4 && now - landing.since < SETTLES && pressedAt < landing.since) land(now, scope, focused)
    }
    focused = focusedIn(scope)
    if (focused) {
      note(focused, scope)
      if (scope === document.body && !focused.closest('.app-navigation')) lastOnPage = focused
      // Something above it may have loaded or gone since.
      if (panel?.kind !== 'choices' && !looseView && now - scrolledAt > 400 && !inView(focused)) { reveal(focused, roomFor(focused), false); scrolledAt = now }
    }
    if (panel) {
      const cells = [...panelBox()?.querySelectorAll<HTMLElement>('button') ?? []]
      if (!cell || !cells.includes(cell)) { cell = firstOf(cells); cell?.scrollIntoView?.({ block: 'nearest' }) }
    }
    show(scope, focused, rest)
  }

  /** Keeps the ring around what has the focus, however it moves. */
  function follow() {
    const element = ring(), target = panel ? cell : focusedIn(scopeNow())
    if (!element) return
    if (!target) { ringed = undefined; element.hidden = true; return }
    if (target !== ringed) {
      ringed = target
      const radius = getComputedStyle(shapeOf(target)).borderTopLeftRadius
      element.style.setProperty('--radius', radius.endsWith('%') ? '999px' : `${Math.max(6, parseFloat(radius) || 0)}px`)
    }
    const zoom = Number(root.style.zoom || 1)
    let { left, top, right, bottom } = boxOf(target)
    // A long programme reaches behind the names of the channels, and out of the window.
    const guide = target.closest('.guide-scroll')
    if (guide) {
      const view = guide.getBoundingClientRect()
      left = Math.max(left, view.left + parseFloat(getComputedStyle(guide).scrollPaddingLeft || '0') * zoom - 4); right = Math.min(right, view.right - 8)
    }
    element.hidden = bottom < 8 || top > innerHeight - 8
    top = Math.max(top, 8); bottom = Math.min(bottom, innerHeight - 8); left = Math.max(left, 8); right = Math.min(right, innerWidth - 8)
    element.style.translate = `${left / zoom}px ${top / zoom}px`
    element.style.width = `${Math.max(0, right - left) / zoom}px`; element.style.height = `${Math.max(0, bottom - top) / zoom}px`
  }

  // Waking and sleeping

  function wake() { awake = true; root.dataset.controller ??= ''; resting = undefined }
  function sleep() {
    if (!awake) return
    awake = false; repeating = undefined
    closeOwn(); giveBack()
    root.removeAttribute('data-controller')
    const focused = document.activeElement
    // Otherwise the player's controls would stay over the film.
    if (focused instanceof HTMLElement && focused.closest('[data-rest]') && !focused.closest('[data-lands]')) focused.blur()
    show(document.body, undefined, undefined)
  }
  // The page moving under a mouse that lies still also counts as the mouse moving, but it stays where it was on the screen.
  let resting: { x: number; y: number } | undefined
  function onMove({ screenX: x, screenY: y }: PointerEvent) { if (!awake) return; if (!resting || echoes()) resting = { x, y }; else if (Math.hypot(x - resting.x, y - resting.y) > 6) sleep() }
  /** Some software, such as Steam, also turns a controller into a keyboard and a mouse. Its buttons then arrive twice, and count once. */
  function echoes() { if (frame) poll(performance.now()); return awake && performance.now() - pressedAt < ECHOES }
  function onKey(event: KeyboardEvent) { if (sending) return; if (echoes()) { event.preventDefault(); event.stopImmediatePropagation() } else sleep() }

  function scroll(by: number, scope: Element, time: number) {
    const focused = focusedIn(scope), pane = [...(focused ? groupsOf(focused, scope) : []), ...scope === document.body ? [] : [scope, ...scope.querySelectorAll('*')]].find(element => element.scrollHeight > element.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(element).overflowY) && element !== document.body)
    const target = scope === document.body && !(focused && pane && pane.contains(focused)) ? document.scrollingElement : pane
    looseView = true
    target?.scrollBy({ top: by * Math.abs(by) * time * 1.6, behavior: 'instant' })
  }

  function eachFrame() {
    if (!document.hasFocus()) { stopPolling(); return }
    frame = requestAnimationFrame(eachFrame)
    const now = performance.now()
    poll(now)
    if (!awake || !frame) return
    if (now >= lookAt) { lookAt = now + LOOK_EVERY; look(now) }
    follow()
  }
  function poll(now: number) {
    const { pressed, held, scroll: by, connected } = pads.read(), time = Math.min(50, now - before)
    before = now
    if (!connected) { stopPolling(); sleep(); return }
    for (const { key, id } of pressed) {
      family = familyOf(id); pressedAt = startedAt = now; noteInput()
      const scope = scopeNow(), asleep = !awake
      if (asleep) wake()
      // The first press only shows where the focus is. A film has none, so there it works at once.
      if (!asleep || restIn(scope) && !focusedIn(scope)) act(key, false)
      repeating = !asleep && (DIRECTIONS.includes(key) || key === 'x' && panel) ? { key, at: now + REPEAT_AFTER } : undefined
      lookAt = 0
    }
    if (repeating && !held.has(repeating.key)) repeating = undefined
    if (repeating && now - startedAt < HELD_FOR) pressedAt = now
    if (repeating && now >= repeating.at) { repeating.at = now + REPEAT_EVERY; pressedAt = now; act(repeating.key, true); lookAt = 0 }
    if (by) { if (!awake && Math.abs(by) > .6) wake(); if (awake) { pressedAt = now; scroll(by, scopeNow(), time) } }
  }
  function startPolling() { if (!frame && !document.hidden && document.hasFocus()) { pads.forget(); before = performance.now(); frame = requestAnimationFrame(eachFrame) } }
  function stopPolling() { cancelAnimationFrame(frame); frame = 0; repeating = undefined }

  return {
    done, press: (text: string) => { if (panel?.kind === 'keyboard') type(panel.field, text) },
    erase: () => { if (panel?.kind === 'keyboard') erase(panel.field) },
    choose: (value: string) => { if (panel?.kind === 'choices') { const { field } = panel; closeOwn(); if (field.value !== value) setValue(field, value) } },
    start(isAwake: boolean) {
      const ends = new AbortController(), listen = (target: EventTarget, event: string, run: (event: never) => void, capture = true) => target.addEventListener(event, run as EventListener, { capture, passive: event !== 'keydown', signal: ends.signal })
      const check = () => { if (document.hidden || !document.hasFocus()) stopPolling(); else startPolling() }
      listen(window, 'pointermove', onMove); listen(window, 'pointerdown', sleep); listen(window, 'wheel', () => { if (awake && !echoes()) sleep() }); listen(window, 'keydown', onKey)
      listen(window, 'scroll', () => { scrolledAt = performance.now() })
      listen(window, 'gamepadconnected', ({ gamepad }: GamepadEvent) => { startPolling(); if (gamepad.mapping === 'standard' && isPressed(gamepad)) wake() }); listen(window, 'focus', check, false); listen(window, 'blur', check, false); listen(document, 'visibilitychange', check)
      if (isAwake) wake()
      startPolling()
      return () => { ends.abort(); stopPolling(); sleep() }
    },
  }
}
export type Engine = ReturnType<typeof createEngine>
export type { Button }
