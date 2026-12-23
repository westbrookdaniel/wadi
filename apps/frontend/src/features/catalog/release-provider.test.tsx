import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/app-store'
import { NewEpisodesSection } from './new-episodes'
import { ReleaseProvider } from './release-provider'

const api = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', () => ({ apiRequest: api, ApiError: Error }))
const day = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10)
const episode = (title: string, watched = false) => ({ id: title, title, season: 1, episode: 1, released: day, releasePrecision: 'date', releaseState: 'released', releaseConflicting: false, videoIds: [title], addonIds: ['a'], watched, position_seconds: 0 })
const show = (id: string, fresh: boolean, episodes: unknown[]) => ({ media_id: id, title: 'Show ' + id, poster: null, fresh, episodes })
const catalog = (id: string, items: unknown[]) => ({ media_type: 'series', media_id: id, stale: false, items, sources: [] })
let library: unknown[], own: Record<string, unknown>
const asked = () => api.mock.calls.map(([path]) => String(path)).filter(path => path.startsWith('/api/episodes/'))
const open = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><ReleaseProvider enabled><NewEpisodesSection onOpenMedia={() => {}} /></ReleaseProvider></QueryClientProvider>)
  return client
}
beforeEach(() => {
  api.mockReset(); useAppStore.setState({ activeProfileId: 'alice' })
  api.mockImplementation((path: string) => path.includes('browse-layout') ? Promise.resolve({ pages: { home: { order: [], hidden: [] } } })
    : path.startsWith('/api/episode-library') ? Promise.resolve({ items: library, truncated: false })
    : Promise.resolve(own[path.split('/').at(-1)!]))
})
it('draws every current show from one answer', async () => {
  library = [show('a', true, [episode('Pilot')]), show('b', true, [episode('Second')])]
  open()
  expect(await screen.findByText(/Pilot/)).toBeInTheDocument()
  expect(screen.getByText(/Second/)).toBeInTheDocument()
  expect(asked()).toEqual([])
})
it('refreshes only the shows the server has no current catalog for, showing what it knows meanwhile', async () => {
  library = [show('a', true, [episode('Pilot')]), show('b', false, [episode('Known')])]
  own = { b: catalog('b', [episode('Newest')]) }
  open()
  expect(await screen.findByText(/Known/)).toBeInTheDocument()
  expect(await screen.findByText(/Newest/)).toBeInTheDocument()
  expect(asked()).toEqual(['/api/episodes/series/b'])
})
it('still works with a server that sends no episodes', async () => {
  library = [{ media_id: 'a', title: 'Show a', poster: null }]
  own = { a: catalog('a', [episode('Pilot')]) }
  open()
  expect(await screen.findByText(/Pilot/)).toBeInTheDocument()
})
it('drops an episode watched since the shared answer', async () => {
  library = [show('a', true, [episode('Pilot')])]
  own = { a: catalog('a', [episode('Pilot')]) }
  const client = open()
  expect(await screen.findByText(/Pilot/)).toBeInTheDocument()
  const { episodesQuery } = await import('@/api/queries')
  // The detail page loads the show's own catalog, then marks the episode watched.
  await act(async () => { await client.fetchQuery(episodesQuery('a', 'alice')) })
  own = { a: catalog('a', [episode('Pilot', true)]) }
  await act(async () => { await client.invalidateQueries({ queryKey: ['episodes', 'a'] }) })
  await waitFor(() => expect(screen.queryByText(/Pilot/)).not.toBeInTheDocument())
})
it('holds the space instead of claiming nothing is new while an unknown show is still answering', async () => {
  library = [show('a', false, [])]
  own = { a: new Promise(() => {}) }
  open()
  await waitFor(() => expect(asked()).toHaveLength(1))
  expect(document.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(6)
  expect(screen.queryByText(/caught up|Checking/)).not.toBeInTheDocument()
})
