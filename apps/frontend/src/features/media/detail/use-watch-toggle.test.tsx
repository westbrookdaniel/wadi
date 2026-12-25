import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import { defaultAutoPlayback } from '@/store/auto-playback'
import { useAppStore } from '@/store/app-store'
import { useSavedProgress } from './player/use-saved-progress'
import type { PlaybackTarget } from './types'
import { useWatchToggle } from './use-watch-toggle'

const request = vi.fn()
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => request(...args), ApiError: class extends Error {} }))

it.each([null, 'show:1:1'])('marks unwatched after the place that is still being saved, or that would mark it watched again (%s)', async videoId => {
  request.mockReset(); useAppStore.getState().setActiveProfileId('robin')
  const saved = Promise.withResolvers<void>(), state = { media_type: 'movie', media_id: 'one', video_id: videoId, watched: false, position_seconds: 0, duration_seconds: 6000, updated_at: null }
  request.mockImplementation(async (path: string) => { if (path === '/api/watch-progress') await saved.promise; return state })
  const asked = () => request.mock.calls.map(([path]) => path as string).filter(path => /watch-(progress|state)$/.test(path))
  const client = new QueryClient(), wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const player = renderHook(() => useSavedProgress({ mediaType: 'movie', mediaId: 'one', videoId } as PlaybackTarget, defaultAutoPlayback), { wrapper })
  act(() => player.result.current.save(5900, 6000)); player.unmount()
  const page = renderHook(() => useWatchToggle('movie', 'one', videoId), { wrapper })
  act(() => page.result.current.mutate(false)); await act(() => new Promise(done => setTimeout(done, 20)))
  expect(asked()).toEqual(['/api/watch-progress'])
  saved.resolve(); await waitFor(() => expect(asked()).toEqual(['/api/watch-progress', '/api/watch-state']))
})
