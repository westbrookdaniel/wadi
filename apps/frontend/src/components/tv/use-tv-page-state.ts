import type { SetStateAction } from 'react'
import { create } from 'zustand'
import { useAppStore } from '@/store/app-store'
import { useDeviceStore } from '@/store/device-store'

// In-memory, profile-scoped browsing state. Never persists search text to disk.
const useBrowseMemory = create<{ values: Record<string, unknown>; save: (key: string, value: unknown) => void }>(set => ({
  values: {},
  save: (key, value) => set(state => ({ values: Object.fromEntries([...Object.entries(state.values).filter(([entry]) => entry !== key).slice(-127), [key, value]]) })),
}))

export function useTvPageState<T>(name: string, initial: T): [T, (next: SetStateAction<T>) => void] {
  const profile = useAppStore(state => state.activeProfileId)
  const tvMode = useDeviceStore(state => state.tvMode)
  // Each mode keeps its own place.
  const key = `${tvMode ? 'tv' : 'page'}:${profile ?? 'guest'}:${name}`
  const remembered = useBrowseMemory(state => state.values[key]) as T | undefined
  const value = remembered ?? initial
  return [value, next => {
    const previous = (useBrowseMemory.getState().values[key] as T | undefined) ?? initial
    const result = typeof next === 'function' ? (next as (previous: T) => T)(previous) : next
    useBrowseMemory.getState().save(key, result)
  }]
}
