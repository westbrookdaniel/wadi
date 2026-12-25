import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/app-store'
import { useSignOut } from './use-session'

const kept = ['wadi.auth.token', 'wadi.auth.profile_id', 'wadi.last-visit']
const stored = () => kept.map(key => localStorage.getItem(key))
let refused: boolean
const ended: (string | null)[] = []
beforeEach(() => {
  refused = false; ended.length = 0
  useAppStore.getState().setToken('old-session'); useAppStore.getState().setActiveProfileId('old-profile')
  vi.stubGlobal('fetch', vi.fn(async (_: string, { headers }: { headers: Headers }) => {
    const token = headers.get('Authorization')
    if (refused && token === 'Bearer old-session') return new Response('{}', { status: 401 })
    ended.push(token); return new Response(null, { status: 204 })
  }))
})
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); useAppStore.getState().setToken(null) })
const otherTab = () => kept.forEach((key, index) => localStorage.setItem(key, ['new-session', 'new-profile', 'new-visit'][index]))
async function signOut() {
  const client = new QueryClient(), { result } = renderHook(useSignOut, { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
  act(() => result.current.mutate()); await waitFor(() => expect(result.current.isIdle || result.current.isPending).toBe(false))
}

it('signs out, and leaves nothing behind', async () => {
  await signOut()
  expect(ended).toEqual(['Bearer old-session']); expect(useAppStore.getState()).toMatchObject({ token: null, activeProfileId: null }); expect(stored()).toEqual([null, null, null])
})
it('leaves the session another tab has started since', async () => {
  otherTab(); await signOut()
  expect(ended).toEqual(['Bearer old-session']); expect(useAppStore.getState()).toMatchObject({ token: null, activeProfileId: null }); expect(stored()).toEqual(['new-session', 'new-profile', 'new-visit'])
})
it('does not end that session either when its own had ended already', async () => {
  otherTab(); refused = true; await signOut()
  expect(ended).toEqual([]); expect(useAppStore.getState()).toMatchObject({ token: 'new-session', activeProfileId: 'new-profile' }); expect(stored()).toEqual(['new-session', 'new-profile', 'new-visit'])
})
it('signs out without a connection', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))); await signOut()
  expect(useAppStore.getState().token).toBeNull(); expect(stored()).toEqual([null, null, null])
})
