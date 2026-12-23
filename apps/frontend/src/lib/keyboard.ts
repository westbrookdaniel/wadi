import { useEffect } from 'react'

export function isTextEntry(element: Element): element is HTMLInputElement | HTMLTextAreaElement {
  return element instanceof HTMLTextAreaElement && !element.readOnly || element instanceof HTMLInputElement &&
    !element.readOnly && ['text', 'search', 'password', 'email', 'url', 'tel', 'number'].includes(element.type)
}

/** A dialog with `data-beside` leaves the page next to it in use, so it only keeps the keys pressed inside it. */
export function isShortcutBlocked(event: KeyboardEvent) {
  return event.defaultPrevented || event.isComposing ||
    Boolean(document.querySelector('[role="dialog"]:not([data-beside]), [role="alertdialog"], [role="listbox"], [role="menu"]')) ||
    event.target instanceof Element && Boolean(event.target.closest('[role="dialog"], input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="slider"]'))
}

let entering: Promise<void> | undefined

/** Always the whole page. A player's own element goes away between programmes, and fullscreen would go with it. */
export async function toggleAppFullscreen() {
  if (document.fullscreenElement) return document.exitFullscreen()
  entering = document.documentElement.requestFullscreen()
  await entering
}

/** For a page that plays video: leaving it also leaves fullscreen, unless the app was fullscreen, or on its way there, before. */
export function usePlayerFullscreen() {
  useEffect(() => {
    if (document.fullscreenElement) return
    const before = entering
    // The browser may still be on its way in.
    return () => { if (entering !== before) void entering?.then(() => document.fullscreenElement ? document.exitFullscreen() : undefined).catch(() => {}) }
  }, [])
}
