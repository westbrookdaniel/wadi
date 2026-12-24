import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Size, Theme } from '@/lib/look'

/** What stays hidden of episodes nobody has watched yet. */
export type Spoilers = 'off' | 'pictures' | 'titles'

// Device preferences intentionally never sync to a profile or another browser.
export const useDeviceStore = create(persist<{
  askForProfile: boolean
  setAskForProfile: (enabled: boolean) => void
  theme: Theme
  setTheme: (theme: Theme) => void
  size: Size
  setSize: (size: Size) => void
  spoilers: Spoilers
  setSpoilers: (spoilers: Spoilers) => void
  detectPlaceholderClips: boolean
  setDetectPlaceholderClips: (enabled: boolean) => void
  conversionEnabled: boolean
  setConversionEnabled: (enabled: boolean) => void
}>((set) => ({
  askForProfile: false,
  setAskForProfile: (askForProfile) => set({ askForProfile }),
  theme: 'system',
  setTheme: (theme) => set({ theme }),
  size: 100,
  setSize: (size) => set({ size }),
  spoilers: 'off',
  setSpoilers: (spoilers) => set({ spoilers }),
  detectPlaceholderClips: true,
  setDetectPlaceholderClips: (detectPlaceholderClips) => set({ detectPlaceholderClips }),
  conversionEnabled: true,
  setConversionEnabled: (conversionEnabled) => set({ conversionEnabled }),
}), { name: 'wadi.device' }))
