import { useRef } from 'react'

/**
 * Runs a menu's choice once the menu has closed and given focus back to its button.
 * A dialog opened any sooner would return focus to a menu item that is gone.
 */
export function useAfterClose() {
  const pending = useRef<(() => void) | null>(null)
  return {
    afterClose: (action: () => void) => { pending.current = action },
    /** For the menu content's `onCloseAutoFocus`; the button is focused right after it returns. */
    onCloseAutoFocus: () => { const action = pending.current; pending.current = null; if (action) queueMicrotask(action) },
  }
}
