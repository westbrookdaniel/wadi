import { createElement, type PropsWithChildren } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { usePlayerPreferences } from './use-player-preferences'
import type { PlayerOverride, PlayerPreferences } from '@/api/types'
import { queryKeys } from '@/api/queries'
import { useAppStore } from '@/store/app-store'
const request = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', () => ({ apiRequest: request, ApiError: Error }))
const defaults: PlayerPreferences = {
  subtitles_enabled: true, subtitle_language: null, subtitle_delay_seconds: 0,
  subtitle_size: 1, subtitle_position: 0, subtitle_text_color: '#FFFFFF',
  subtitle_background_color: '#000000', subtitle_background_opacity: 0,
  subtitle_outline_color: '#000000', subtitle_outline_style: 'outline', subtitle_font_family: 'sans-serif',
  subtitle_offset_x: 0, subtitle_offset_y: 0, playback_speed: 1,
  preferred_audio_language: null, preferred_audio_track_id: null,
}
it('hydrates a delayed title override after device defaults are already cached', async () => {
  localStorage.clear()
  useAppStore.getState().setActiveProfileId('hydration-profile')
  const pending = Promise.withResolvers<PlayerOverride>()
  request.mockReturnValue(pending.promise)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.playerDefaults, defaults)
  const wrapper = ({ children }: PropsWithChildren) => createElement(QueryClientProvider, { client }, children)
  const hook = renderHook(() => usePlayerPreferences({ mediaType: 'series', overrideMediaId: 'delayed-title' }), { wrapper })
  try {
    await waitFor(() => expect(request).toHaveBeenCalled())
    await act(async () => { pending.resolve({ playback_speed: 2, subtitle_size: 1.5 }); await pending.promise })
    await waitFor(() => expect(hook.result.current.playbackState.playbackSpeed).toBe(2))
    expect(hook.result.current.playbackState.subtitleSize).toBe(1.5)
  } finally { hook.unmount(); client.clear(); useAppStore.getState().setActiveProfileId(null); localStorage.clear() }
})

it('preserves legacy appearance, saves immediately, resets without resurrecting overrides, and reloads defaults', async () => {
  localStorage.clear()
  useAppStore.getState().setActiveProfileId('reset-profile')
  request.mockResolvedValue({ ...defaults, subtitle_size: 0.8, subtitle_outline_color: '#ff0000' })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.playerDefaults, { ...defaults, subtitle_size: 1.15, subtitle_outline_width: 3 })
  const wrapper = ({ children }: PropsWithChildren) => createElement(QueryClientProvider, { client }, children)
  const options = { mediaType: 'series', overrideMediaId: 'custom-title' }
  const hook = renderHook(() => usePlayerPreferences(options), { wrapper })
  try {
    await waitFor(() => expect(hook.result.current.playbackState.subtitleSize).toBe(0.8))
    expect(hook.result.current.playbackState.subtitleOutlineWidth).toBe(1.5)
    const key = JSON.stringify(['wadi.device.override.v1', 'reset-profile', 'series', 'custom-title'])
    // No render/effect or timer settle between edits and inspecting storage.
    act(() => {
      hook.result.current.updatePlaybackState({ subtitleOutlineWidth: 4 })
      hook.result.current.updatePlaybackState({ subtitleSize: 1.7 })
      expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ subtitle_outline_width: 4, subtitle_size: 1.7 })
      hook.unmount()
    })
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ subtitle_outline_width: 4, subtitle_size: 1.7 })
    const second = renderHook(() => usePlayerPreferences(options), { wrapper })
    await waitFor(() => expect(second.result.current.playbackState.subtitleOutlineWidth).toBe(4))
    await act(async () => { await second.result.current.resetToDefaults() })
    expect(second.result.current.playbackState.subtitleSize).toBe(1.15)
    expect(second.result.current.playbackState.subtitleOutlineWidth).toBe(3)
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({})
    second.unmount()
    client.removeQueries({ queryKey: queryKeys.playerOverride('series', 'custom-title', 'reset-profile') })
    const third = renderHook(() => usePlayerPreferences(options), { wrapper })
    await waitFor(() => expect(third.result.current.playbackState.subtitleOutlineWidth).toBe(3))
    expect(third.result.current.playbackState.subtitleSize).toBe(1.15)
    third.unmount()
  } finally { hook.unmount(); client.clear(); useAppStore.getState().setActiveProfileId(null); localStorage.clear() }
})

it('saves only what was changed, so the rest of a title still follows the settings', async () => {
  localStorage.clear()
  useAppStore.getState().setActiveProfileId('missing-tracks')
  request.mockResolvedValue({})
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.playerDefaults, { ...defaults, subtitle_language: 'spa' })
  const wrapper = ({ children }: PropsWithChildren) => createElement(QueryClientProvider, { client }, children)
  const hook = renderHook(() => usePlayerPreferences({ mediaType: 'movie', overrideMediaId: 'no-tracks' }), { wrapper })
  try {
    await waitFor(() => expect(hook.result.current.playbackState.preferredSubtitleLanguage).toBe('spa'))
    act(() => hook.result.current.updatePlaybackState({ subtitleSize: 2 }))
    const key = JSON.stringify(['wadi.device.override.v1', 'missing-tracks', 'movie', 'no-tracks'])
    const saved = () => Object.keys(JSON.parse(localStorage.getItem(key)!)).sort()
    expect(saved()).toEqual(['subtitle_size'])
    // An outline and a background that were not made for each other look broken.
    act(() => hook.result.current.updatePlaybackState({ subtitleOutlineStyle: 'shadow' }))
    const look = ['subtitle_background_color', 'subtitle_background_opacity', 'subtitle_outline_color', 'subtitle_outline_style', 'subtitle_outline_width', 'subtitle_size']
    expect(saved()).toEqual(look)
    act(() => hook.result.current.updatePlaybackState({ playbackSpeed: 1.5 }))
    expect(saved()).toEqual(['playback_speed', ...look])
    expect(hook.result.current).toMatchObject({ styled: true, customised: true })
    act(() => hook.result.current.resetStyle())
    expect(saved()).toEqual(['playback_speed'])
    expect(hook.result.current).toMatchObject({ styled: false, customised: true, playbackState: { subtitleSize: 1, playbackSpeed: 1.5 } })
    act(() => hook.result.current.resetToDefaults())
    expect(saved()).toEqual([])
    expect(hook.result.current.customised).toBe(false)
  } finally { hook.unmount(); client.clear(); useAppStore.getState().setActiveProfileId(null); localStorage.clear() }
})

it('starts from the profile’s subtitle style, then this device’s, and keeps a title’s own choice', async () => {
  localStorage.clear()
  const { subtitle_size, subtitle_text_color, subtitle_background_color, subtitle_background_opacity, subtitle_outline_color, subtitle_outline_style, subtitle_font_family } = defaults
  const style = { subtitle_size, subtitle_text_color, subtitle_background_color, subtitle_background_opacity, subtitle_outline_color, subtitle_outline_width: 2, subtitle_outline_style, subtitle_font_family }
  let answer: () => unknown = () => ({ style: { ...style, subtitle_size: 1.6, subtitle_text_color: '#FFFF00' } })
  request.mockImplementation(async (path: string) => path.endsWith('/subtitle-style') ? answer() : path.includes('player-override') ? (path.includes('custom') ? { subtitle_size: 0.8 } : {}) : { ...defaults, subtitle_size: 1.3, playback_speed: 1.5 })
  const open = async (profile: string, title: string) => {
    useAppStore.getState().setActiveProfileId(profile)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const hook = renderHook(() => usePlayerPreferences({ mediaType: 'movie', overrideMediaId: title }), { wrapper: ({ children }: PropsWithChildren) => createElement(QueryClientProvider, { client }, children) })
    await waitFor(() => expect(hook.result.current.playbackState.playbackSpeed).toBe(1.5))
    const { subtitleSize, subtitleTextColor } = hook.result.current.playbackState
    hook.unmount(); client.clear()
    return [subtitleSize, subtitleTextColor]
  }
  try {
    expect(await open('style-a', 'plain')).toEqual([1.6, '#FFFF00'])
    expect(await open('style-a', 'custom')).toEqual([0.8, '#FFFF00'])
    // Offline: the last style this profile had, not another profile's or the device's.
    answer = () => { throw new Error('offline') }
    expect(await open('style-a', 'plain')).toEqual([1.6, '#FFFF00'])
    expect(await open('style-b', 'plain')).toEqual([1.3, '#FFFFFF'])
    // Never saved one: this device's earlier style.
    answer = () => ({ style: null })
    expect(await open('style-a', 'plain')).toEqual([1.3, '#FFFFFF'])
  } finally { useAppStore.getState().setActiveProfileId(null); localStorage.clear() }
})

it('is ready with the defaults when a title’s older choices cannot be fetched', async () => {
  localStorage.clear()
  useAppStore.getState().setActiveProfileId('no-answer')
  request.mockRejectedValue(new Error('offline'))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.playerDefaults, { ...defaults, subtitle_language: 'spa' })
  const wrapper = ({ children }: PropsWithChildren) => createElement(QueryClientProvider, { client }, children)
  const hook = renderHook(() => usePlayerPreferences({ mediaType: 'movie', overrideMediaId: 'no-answer' }), { wrapper })
  try {
    await waitFor(() => expect(hook.result.current).toMatchObject({ ready: true, playbackState: { preferredSubtitleLanguage: 'spa' } }))
  } finally { hook.unmount(); client.clear(); useAppStore.getState().setActiveProfileId(null); localStorage.clear() }
})

it('leaves behind an old delay and an audio track id that say nothing about their file', async () => {
  localStorage.clear()
  useAppStore.getState().setActiveProfileId('older')
  request.mockResolvedValue({ subtitle_delay_seconds: 2.5, preferred_audio_language: 'jpn', preferred_audio_track_id: '2' })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.playerDefaults, defaults)
  const wrapper = ({ children }: PropsWithChildren) => createElement(QueryClientProvider, { client }, children)
  const hook = renderHook(() => usePlayerPreferences({ mediaType: 'series', overrideMediaId: 'older-show' }), { wrapper })
  try {
    await waitFor(() => expect(hook.result.current.ready).toBe(true))
    expect(hook.result.current.playbackState).toMatchObject({ subtitleDelay: 0, preferredAudioLanguage: 'jpn', preferredAudioTrackId: null })
    act(() => hook.result.current.updatePlaybackState({ preferredAudioTrackId: '3', preferredAudioSource: 'one-file', subtitleSync: { film: 0.5 } }))
    hook.unmount()
    client.removeQueries({ queryKey: queryKeys.playerOverride('series', 'older-show', 'older') })
    const again = renderHook(() => usePlayerPreferences({ mediaType: 'series', overrideMediaId: 'older-show' }), { wrapper })
    await waitFor(() => expect(again.result.current.playbackState).toMatchObject({ preferredAudioTrackId: '3', preferredAudioSource: 'one-file', subtitleSync: { film: 0.5 } }))
    again.unmount()
  } finally { client.clear(); useAppStore.getState().setActiveProfileId(null); localStorage.clear() }
})
