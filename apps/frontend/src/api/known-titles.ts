import { hashKey } from '@tanstack/react-query'

import { useAppStore } from '@/store/app-store'

// Titles this profile started, finished, saved or turned down since the page loaded. The server leaves
// them out of its next picks. This does the same for the picks already here and the copy kept on the device.
const known = new Set<string>()
const listeners = new Set<() => void>()
let changedAt = 0

type Title = { type: string; id: string }
const keyOf = ({ type, id }: Title) => hashKey([useAppStore.getState().authRevision, useAppStore.getState().activeProfileId, type, id])

export const isKnownTitle = (title: Title) => known.has(keyOf(title))
export function setKnownTitle(title: Title, value = true) {
  const key = keyOf(title)
  if (known.has(key) === value) return
  if (value) known.add(key); else known.delete(key)
  for (const listener of listeners) listener()
}
export function onKnownTitles(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Picks answered before this time may be missing something the viewer did. */
export const libraryChangedAt = () => changedAt
export function markLibraryChanged() { changedAt = Date.now() }
