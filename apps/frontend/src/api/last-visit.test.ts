import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LAST_VISIT_KEY, useAppStore } from '@/store/app-store'
import { setKnownTitle } from './known-titles'
import { keepLastVisit, restoreLastVisit } from './last-visit'
import { openScope } from './query-scope'
import { queryKeys } from './queries'
import type { Picks } from './types'

const DAY = 24 * 60 * 60 * 1000
const stored = () => localStorage.getItem(LAST_VISIT_KEY)
const client = () => new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })

function fillHome(to: QueryClient, { items = 1 } = {}) {
  to.setQueryData(queryKeys.profiles, [{ id: 'alice', name: 'Alice', avatar_key: 'avatar-1', theme_color: null }, { id: 'bob', name: 'Bob', avatar_key: 'avatar-2', theme_color: null }])
  to.setQueryData(queryKeys.catalogs, [{ addon_id: 'a', addon_name: 'Addon', catalog: { id: 'top', type: 'movie' } }])
  to.setQueryData(queryKeys.lists, [{ id: 'saved', name: 'Saved', is_default: true }])
  to.setQueryData(queryKeys.browseLayout, { pages: { home: { order: [], hidden: [] } } })
  to.setQueryData(queryKeys.continueWatching(12), [{ media_type: 'movie', media_id: 'film', video_id: null, position_seconds: 9, watched: false }])
  to.setQueryData(queryKeys.listItems('saved'), Array.from({ length: items }, (_, id) => ({ id: String(id), media_type: 'movie', media_id: 'film' + id, title: 'Film', poster: null, meta: { videos: ['PRIVATE-META'] } })))
  to.setQueryData(queryKeys.catalog('movie', 'top', { addon_id: 'a' }), Array.from({ length: 40 }, (_, id) => ({ id: String(id), type: 'movie', name: 'Film ' + id, raw: { note: 'PRIVATE-RAW' } })))
  to.setQueryData(queryKeys.catalog('movie', 'top', { search: 'PRIVATE-SEARCH' }), [{ id: 'x', type: 'movie', name: 'X', raw: {} }])
  to.setQueryData(queryKeys.meta('movie', 'film'), { responses: [{ addon_id: 'a', response: { meta: { id: 'film', type: 'movie', name: 'Film', logo: 'https://images.example/logo.png', videos: ['PRIVATE-VIDEO'] } } }] })
  to.setQueryData(queryKeys.addons, [{ source_url: 'https://addon.example/PRIVATE-KEY/manifest.json' }])
  to.setQueryData(queryKeys.streams('movie', 'film'), [{ url: 'https://stream.example/PRIVATE-STREAM' }])
}
function visit(options?: { items?: number }) {
  const first = client(), stop = keepLastVisit(first, null)
  fillHome(first, options)
  first.setQueryData(queryKeys.me, { id: 'user', email: 'PRIVATE-EMAIL@example.com', active_profile_id: 'alice' })
  vi.advanceTimersByTime(2500)
  stop()
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  useAppStore.getState().setToken('session-one')
  useAppStore.getState().setActiveProfileId('alice')
})
afterEach(() => vi.useRealTimers())

describe('last visit', () => {
  it('restores the home page for the same session and profile, and refetches all of it', () => {
    visit()
    const next = client()
    expect(restoreLastVisit(next)).toBe('user')
    expect(next.getQueryData<unknown[]>(queryKeys.catalog('movie', 'top', { addon_id: 'a' }))).toHaveLength(12)
    expect(next.getQueryData(queryKeys.listItems('saved'))).toMatchObject([{ media_id: 'film0', meta: null }])
    expect(next.getQueryData(queryKeys.meta('movie', 'film'))).toMatchObject({ partial: true, responses: [{ response: { meta: { logo: 'https://images.example/logo.png' } } }] })
    const queries = next.getQueryCache().getAll()
    expect(queries.length).toBeGreaterThan(6)
    expect(queries.every(query => query.isStale())).toBe(true)
    expect(next.getQueryData(queryKeys.me)).toBeUndefined()
  })
  it('never stores account details, addon addresses, stream links or searches', () => {
    visit()
    expect(stored()).not.toBeNull()
    expect(stored()).not.toMatch(/PRIVATE|session-one/)
  })
  it('is not written before the server has confirmed the session', () => {
    const first = client(), stop = keepLastVisit(first, null)
    fillHome(first); vi.advanceTimersByTime(5000); stop()
    expect(stored()).toBeNull()
  })
  it('is never shown to another profile', () => {
    visit()
    useAppStore.getState().setActiveProfileId('bob')
    const next = openScope(useAppStore.getState().authRevision, 'bob')
    expect(next.restoredFrom).toBeNull()
    expect(next.client.getQueryCache().getAll()).toHaveLength(0)
  })
  describe('picks', () => {
    const title = (id: string) => ({ wildcard: false, reason: { kind: 'finished', text: `Because you finished ${id} before` }, facts: { id, type: 'movie' as const, name: id, genres: ['drama'], directors: [], cast: ['PRIVATE-CAST'], runtime: 104 } })
    const layout = (hero: object) => ({ pages: { home: { order: [], hidden: [] } }, hero })
    function pickVisit(hero: object = { hidden: false, source: 'auto' }) {
      const first = client(), stop = keepLastVisit(first, null)
      fillHome(first)
      first.setQueryData(queryKeys.browseLayout, layout(hero))
      first.setQueryData(queryKeys.picks, { day: '2030-01-01', stale: false, items: Array.from({ length: 18 }, (_, index) => title(`pick-${index}`)) })
      first.setQueryData(queryKeys.me, { id: 'user' })
      vi.advanceTimersByTime(2500)
      return { first, stop }
    }
    const restored = () => { const next = client(); restoreLastVisit(next); return next.getQueryData<Picks>(queryKeys.picks)?.items.map(item => item.facts.id) }

    it('come back with their reasons, for that profile only', () => {
      pickVisit().stop()
      expect(stored()).not.toMatch(/PRIVATE/)
      expect(restored()).toHaveLength(12)
      useAppStore.getState().setActiveProfileId('bob')
      expect(restored()).toBeUndefined()
    })
    it.each([{ hidden: true, source: 'auto' }, { hidden: false, source: 'first' }])('are left out when the top of Home shows something else', hero => {
      pickVisit(hero).stop()
      expect(stored()).not.toBeNull()
      expect(stored()).not.toMatch(/pick-0|Because/)
    })
    it('are kept when they are one of several things there', () => {
      pickVisit({ hidden: false, source: 'first', sources: [{ key: 'first', on: true }, { key: 'auto', on: true }] }).stop()
      expect(restored()).toHaveLength(12)
    })
    it('leave the copy as soon as they are turned off, even when the rest of Home is forgotten', () => {
      const { first, stop } = pickVisit()
      first.removeQueries({ queryKey: ['catalogs'] })
      first.setQueryData(queryKeys.browseLayout, layout({ hidden: true, source: 'auto' })); stop()
      expect(stored()).not.toMatch(/pick-0|Because/)
    })
    it('lose a title as soon as it is started, and keep it out of the next copy', () => {
      const { first, stop } = pickVisit()
      setKnownTitle({ type: 'movie', id: 'pick-1' })
      expect(restored()?.slice(0, 2)).toEqual(['pick-0', 'pick-2'])
      first.setQueryData(queryKeys.lists, [{ id: 'saved', name: 'Saved', is_default: true }]); vi.advanceTimersByTime(2500); stop()
      expect(restored()?.slice(0, 2)).toEqual(['pick-0', 'pick-2'])
      setKnownTitle({ type: 'movie', id: 'pick-1' }, false)
    })
  })
  it('is removed on sign-out, an expired session and a new sign-in', () => {
    for (const token of [null, 'session-two']) {
      visit(); expect(stored()).not.toBeNull()
      useAppStore.getState().setToken(token)
      expect(stored()).toBeNull()
      useAppStore.getState().setToken('session-one'); useAppStore.getState().setActiveProfileId('alice')
    }
  })
  it('is refused for another session even if the copy survived', () => {
    visit()
    const copy = stored()!
    useAppStore.getState().setToken('session-two'); useAppStore.getState().setActiveProfileId('alice')
    localStorage.setItem(LAST_VISIT_KEY, copy)
    expect(restoreLastVisit(client())).toBeNull()
    expect(stored()).toBeNull()
  })
  it('is not written by a tab whose session was replaced in another tab', () => {
    const first = client(), stop = keepLastVisit(first, null)
    fillHome(first); first.setQueryData(queryKeys.me, { id: 'user' })
    localStorage.setItem('wadi.auth.token', 'someone-else')
    vi.advanceTimersByTime(5000); stop()
    expect(stored()).toBeNull()
  })
  it('is dropped when too old, from another version, damaged or the wrong shape', () => {
    visit()
    const good = JSON.parse(stored()!) as { savedAt: number; version: number; entries: [unknown[], number, unknown][] }
    expect(restoreLastVisit(client(), Date.now() + 8 * DAY)).toBeNull()
    for (const bad of [JSON.stringify({ ...good, version: 0 }), '{"broken', JSON.stringify({ ...good, entries: good.entries.map(([head, at]) => [head, at, { wrong: true }]) })]) {
      localStorage.setItem(LAST_VISIT_KEY, bad)
      const next = client()
      expect(restoreLastVisit(next)).toBeNull()
      expect(next.getQueryCache().getAll()).toHaveLength(0)
      expect(stored()).toBeNull()
    }
  })
  it('stays within its size limit and still keeps the rest of the page', () => {
    visit({ items: 20_000 })
    expect(stored()!.length).toBeLessThan(510_000)
    const next = client(); restoreLastVisit(next)
    expect(next.getQueryData(queryKeys.listItems('saved'))).toBeUndefined()
    expect(next.getQueryData(queryKeys.lists)).toBeDefined()
  })
  it('is thrown away when the session turns out to belong to another account', () => {
    visit()
    const next = client(), from = restoreLastVisit(next), stop = keepLastVisit(next, from)
    next.setQueryData(queryKeys.me, { id: 'someone-else' }); stop()
    expect(stored()).toBeNull()
    expect(useAppStore.getState().activeProfileId).toBeNull()
  })
  it('is removed when the profile was deleted on another device, and not written again', () => {
    visit()
    const next = client(), stop = keepLastVisit(next, restoreLastVisit(next))
    next.setQueryData(queryKeys.me, { id: 'user' })
    expect(stored()).not.toBeNull()
    next.setQueryData(queryKeys.profiles, [{ id: 'bob', name: 'Bob', avatar_key: 'avatar-2', theme_color: null }])
    expect(stored()).toBeNull()
    next.setQueryData(queryKeys.lists, [{ id: 'saved', name: 'Saved', is_default: true }])
    vi.advanceTimersByTime(5000); stop()
    expect(stored()).toBeNull()
  })
  it('is not brought back by a tab left open after signing out in another one', () => {
    const open = client(), stop = keepLastVisit(open, null)
    fillHome(open); open.setQueryData(queryKeys.me, { id: 'user' })
    for (const key of [LAST_VISIT_KEY, 'wadi.auth.token', 'wadi.auth.profile_id']) localStorage.removeItem(key)
    open.setQueryData(queryKeys.lists, [{ id: 'saved', name: 'Saved', is_default: true }])
    vi.advanceTimersByTime(5000); stop()
    expect(stored()).toBeNull()
  })
  it('leaves no old copy behind when storage is full', () => {
    visit(); expect(stored()).not.toBeNull()
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
    try { visit() } finally { full.mockRestore() }
    expect(stored()).toBeNull()
  })
  it('survives a desktop restart but not a desktop sign-out', () => {
    vi.stubGlobal('wadiDesktop', {})
    try {
      const start = () => { useAppStore.setState({ token: null }); useAppStore.getState().setToken('desktop-session') }
      start(); useAppStore.getState().setActiveProfileId('alice')
      visit(); start()
      expect(restoreLastVisit(client())).toBe('user')
      useAppStore.getState().setToken(null)
      expect(stored()).toBeNull()
    } finally { vi.unstubAllGlobals() }
  })
  it('works without storage', () => {
    const blocked = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    expect(restoreLastVisit(client())).toBeNull()
    blocked.mockRestore()
  })
})

describe('query scope', () => {
  it('carries only the account and its profiles from sign-in to the first profile', () => {
    const { authRevision, setActiveProfileId } = useAppStore.getState()
    setActiveProfileId(null)
    const signIn = openScope(authRevision, null)
    signIn.client.setQueryData(queryKeys.me, { id: 'user' })
    signIn.client.setQueryData(queryKeys.profiles, [{ id: 'alice' }])
    signIn.client.setQueryData(queryKeys.lists, [{ id: 'saved' }])
    setActiveProfileId('alice')
    const alice = openScope(authRevision, 'alice')
    expect(alice.client.getQueryData(queryKeys.me)).toEqual({ id: 'user' })
    expect(alice.client.getQueryCache().getAll()).toHaveLength(2)
    setActiveProfileId('bob')
    expect(openScope(authRevision, 'bob').client.getQueryCache().getAll()).toHaveLength(0)
  })
  it('carries nothing into another session', () => {
    useAppStore.getState().setActiveProfileId(null)
    const before = openScope(useAppStore.getState().authRevision, null)
    before.client.setQueryData(queryKeys.me, { id: 'user' })
    useAppStore.getState().setToken('session-two'); useAppStore.getState().setActiveProfileId('alice')
    expect(openScope(useAppStore.getState().authRevision, 'alice').client.getQueryCache().getAll()).toHaveLength(0)
  })
})
