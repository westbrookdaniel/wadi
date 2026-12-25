import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiRequest } from './client'
import { useAppStore } from '@/store/app-store'
afterEach(() => { vi.unstubAllGlobals(); useAppStore.getState().setToken(null) })
it('does not sign out a new session when an old request returns unauthorized', async () => {
  let finish: (response: Response) => void = () => { throw new Error('Request was not started') }
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { finish = resolve })))
  useAppStore.getState().setToken('old-session')
  const pending=apiRequest('/api/auth/me')
  useAppStore.getState().setToken('new-session')
  finish(new Response(JSON.stringify({error:'Session expired'}),{status:401}))
  await expect(pending).rejects.toThrow('Session expired')
  expect(useAppStore.getState().token).toBe('new-session')
})
it('retains login on network failure and clears it on current-session expiry', async () => {
  useAppStore.getState().setToken('session')
  vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('offline')))
  await expect(apiRequest('/api/auth/me')).rejects.toThrow()
  expect(useAppStore.getState().token).toBe('session')
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('{}',{status:401})))
  await expect(apiRequest('/api/auth/me')).rejects.toThrow()
  expect(useAppStore.getState().token).toBeNull()
})
it('clears all active account state and advances the session revision on expiry', async () => {
  const store = useAppStore.getState()
  store.setToken('expired')
  store.setActiveProfileId('old-profile')
  store.setSelectedListId('old-list')
  const revision = useAppStore.getState().authRevision
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 401 })))
  await expect(apiRequest('/api/auth/me')).rejects.toThrow()
  expect(useAppStore.getState()).toMatchObject({ token: null, activeProfileId: null, selectedListId: null, authRevision: revision + 1 })
})

it('pins a request to the profile selected at invocation even if selection changes before completion', async () => {
  const response = Promise.withResolvers<Response>()
  const fetcher = vi.fn((url: string, options: RequestInit) => { void url; void options; return response.promise })
  vi.stubGlobal('fetch', fetcher)
  useAppStore.setState({ activeProfileId: 'alice' })
  const pending = apiRequest('/api/watch-progress', { method: 'PUT', body: { position_seconds: 42 } })
  useAppStore.setState({ activeProfileId: 'bob' })
  expect(new Headers(fetcher.mock.calls[0]?.[1].headers).get('X-Wadi-Profile')).toBe('alice')
  response.resolve(new Response('{}'))
  await pending
})
it('cancels a desktop request and rejects promptly when its query is aborted', async () => {
  const pending = Promise.withResolvers<{ status: number; body: unknown }>()
  const cancel = vi.fn(async () => {})
  const request = vi.fn(() => pending.promise)
  vi.stubGlobal('window', { wadiDesktop: { request, cancelRequest: cancel } })
  const controller = new AbortController()
  const result = apiRequest('/api/streams/movie/film', { signal: controller.signal })
  const rejection = expect(result).rejects.toMatchObject({ name: 'AbortError' })
  controller.abort()
  await rejection
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(cancel).toHaveBeenCalledWith(expect.any(String))
  pending.resolve({ status: 401, body: {} })
  await Promise.resolve()
})

it('says the same as the browser when the desktop app gets no answer, without what Electron says about it', async () => {
  vi.stubGlobal('window', { wadiDesktop: { request: async () => { throw new Error("Error invoking remote method 'api': TypeError: fetch failed") } } })
  await expect(apiRequest('/api/test')).rejects.toMatchObject({ name: 'ApiError', status: 503, message: expect.not.stringContaining('invoking') })
})

describe('signed in again in another tab', () => {
  const expired = () => vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })))
  /** What the other tab leaves in the storage both share. */
  const otherTab = (token: string | null, profile = 'new-profile') => {
    if (token) { localStorage.setItem('wadi.auth.token', token); localStorage.setItem('wadi.auth.profile_id', profile); localStorage.setItem('wadi.last-visit', 'new-visit') }
    else localStorage.removeItem('wadi.auth.token')
  }
  beforeEach(() => { useAppStore.getState().setToken('old-session'); useAppStore.getState().setActiveProfileId('old-profile'); expired() })

  it('goes on with the newer session instead of ending it', async () => {
    const revision = useAppStore.getState().authRevision
    otherTab('new-session')
    await expect(apiRequest('/api/auth/me')).rejects.toMatchObject({ status: 401 })
    expect(useAppStore.getState()).toMatchObject({ token: 'new-session', activeProfileId: 'new-profile', selectedListId: null, authRevision: revision + 1 })
    expect(['wadi.auth.token', 'wadi.auth.profile_id', 'wadi.last-visit'].map(key => localStorage.getItem(key))).toEqual(['new-session', 'new-profile', 'new-visit'])
  })
  it('signs out when that session has ended as well', async () => {
    otherTab('new-session')
    await expect(apiRequest('/api/auth/me')).rejects.toThrow()
    await expect(apiRequest('/api/auth/me')).rejects.toThrow()
    expect(useAppStore.getState().token).toBeNull()
    expect(localStorage.getItem('wadi.auth.token')).toBeNull()
  })
  it('signs out when the other tab signed out', async () => {
    otherTab(null)
    await expect(apiRequest('/api/auth/me')).rejects.toThrow()
    expect(useAppStore.getState()).toMatchObject({ token: null, activeProfileId: null })
  })
})
