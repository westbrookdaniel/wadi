import { useLayoutEffect } from 'react'
import { create } from 'zustand'

/** The question on screen, until it is answered. `DiscardDialog` draws it. */
export const useDiscardQuestion = create<{ answer: ((discard: boolean) => void) | null }>(() => ({ answer: null }))

/** Whether the page open now has work on it that would be lost. */
let unsavedPage = false

/** Goes on at once when nothing is unsaved, and otherwise once someone chose to discard it. */
export function discardThen(go: () => void, unsaved = unsavedPage) {
  if (!unsaved) { go(); return }
  // Pressed again while it asks.
  if (useDiscardQuestion.getState().answer) return
  useDiscardQuestion.setState({ answer: discard => { useDiscardQuestion.setState({ answer: null }); if (discard) go() } })
}

/** The browser asks in its own words, and the desktop app in ours. */
const holdOn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }

/** Leaving the page asks first while this is true. */
export function useUnsaved(unsaved: boolean) {
  // Not an effect that runs later: a page that takes this one's place may go somewhere at once.
  useLayoutEffect(() => {
    if (!unsaved) return
    unsavedPage = true
    window.addEventListener('beforeunload', holdOn)
    return () => {
      unsavedPage = false
      window.removeEventListener('beforeunload', holdOn)
      useDiscardQuestion.getState().answer?.(false)
    }
  }, [unsaved])
}
export const hasUnsaved = () => unsavedPage
