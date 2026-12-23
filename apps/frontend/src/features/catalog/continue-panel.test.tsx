import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { keepLastVisit } from '@/api/last-visit'
import { continueWatchingQuery, queryKeys } from '@/api/queries'
import { ToastProvider } from '@/components/ui/toast'
import { LAST_VISIT_KEY, useAppStore } from '@/store/app-store'
import { useQuery } from '@tanstack/react-query'
import { ContinuePanel } from './continue-panel'

const request = vi.fn()
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => request(...args), ApiError: class extends Error {} }))
afterEach(() => { cleanup(); request.mockReset() })

const items = ['one', 'two'].map((id, index) => ({ media_type: 'movie', media_id: id, video_id: null, watched: false, position_seconds: 600, duration_seconds: 6000, updated_at: `2026-01-0${2 - index}T00:00:00Z` }))
function setup(write: (path: string, body: Record<string, unknown>) => Promise<unknown>, client = new QueryClient({ defaultOptions: { queries: { retry: false } } }), type = 'movie') {
  let hidden: unknown[] = []
  request.mockImplementation(async (path: string, options?: { body?: Record<string, unknown> }) => {
    if (path.startsWith('/api/continue-watching?')) return { items: items.filter(item => !hidden.includes(item.media_id)).map(item => ({ ...item, media_type: type })) }
    if (path.startsWith('/api/meta/')) return { responses: [{ response: { meta: { name: `Synthetic ${path.includes('/one') ? 'one' : 'two'}` } } }] }
    const body = options!.body!
    const result = await write(path, body)
    hidden = body.dismissed === true || body.watched === true ? [...hidden, body.media_id] : hidden.filter(id => id !== body.media_id)
    return result
  })
  const onOpen = vi.fn()
  const Panel = () => <ContinuePanel items={useQuery(continueWatchingQuery(12)).data ?? []} onOpen={onOpen} />
  render(<QueryClientProvider client={client}><ToastProvider><Panel /></ToastProvider></QueryClientProvider>)
  return onOpen
}

it('removes a title at once without opening it, keeps focus in the list, and undoes', async () => {
  const write = vi.fn().mockResolvedValue(null)
  const onOpen = setup(write)
  await userEvent.click(await screen.findByRole('button', { name: 'Remove Synthetic one from Continue Watching' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Continue Synthetic one' })).not.toBeInTheDocument())
  expect(screen.getByRole('button', { name: 'Remove Synthetic two from Continue Watching' })).toHaveFocus()
  expect(write).toHaveBeenLastCalledWith('/api/continue-watching/dismissed', { media_type: 'movie', media_id: 'one', video_id: null, dismissed: true })
  expect(onOpen).not.toHaveBeenCalled()
  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  expect(await screen.findByRole('button', { name: 'Continue Synthetic one' })).toBeInTheDocument()
  expect(write).toHaveBeenLastCalledWith('/api/continue-watching/dismissed', expect.objectContaining({ media_id: 'one', dismissed: false }))
})

it('marks as watched and restores the saved place on undo', async () => {
  const write = vi.fn().mockResolvedValue({})
  setup(write)
  await userEvent.click(await screen.findByRole('button', { name: 'Mark Synthetic one as watched' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(write).toHaveBeenLastCalledWith('/api/watch-state', { media_type: 'movie', media_id: 'one', video_id: null, watched: false, position_seconds: 600 }))
})

it('tells apart two episodes of one series', async () => {
  const episodes = [1, 2].map(number => ({ ...items[0], media_type: 'series', media_id: 'show', video_id: `show:1:${number}` }))
  request.mockResolvedValue({ responses: [{ response: { meta: { name: 'Synthetic show', videos: [1, 2].map(episode => ({ id: `show:1:${episode}`, season: 1, episode })) } } }] })
  render(<QueryClientProvider client={new QueryClient()}><ToastProvider><ContinuePanel items={episodes} onOpen={() => {}} /></ToastProvider></QueryClientProvider>)
  expect(await screen.findByRole('button', { name: 'Mark Synthetic show S1 E1 as watched' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Remove Synthetic show S1 E2 from Continue Watching' })).toBeInTheDocument()
})

it('undoes to the place the server had, not an older one still on screen', async () => {
  const write = vi.fn().mockResolvedValue({ position_seconds: 2400 })
  setup(write)
  await userEvent.click(await screen.findByRole('button', { name: 'Mark Synthetic one as watched' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(write).toHaveBeenLastCalledWith('/api/watch-state', expect.objectContaining({ watched: false, position_seconds: 2400 })))
})

it('puts the row back when the request fails', async () => {
  setup(() => Promise.reject(new Error('Offline')))
  await userEvent.click(await screen.findByRole('button', { name: 'Remove Synthetic one from Continue Watching' }))
  expect(await screen.findByText(/Could not update Synthetic one/)).toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: /^Continue / }).map(button => button.getAttribute('aria-label'))).toEqual(['Continue Synthetic one', 'Continue Synthetic two'])
})

it('keeps the saved copy of Home in step, so a removed title does not return on the next visit', async () => {
  useAppStore.getState().setToken('session')
  useAppStore.getState().setActiveProfileId('robin')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const stop = keepLastVisit(client, null)
  client.setQueryData(queryKeys.me, { id: 'user' })
  client.setQueryData(queryKeys.profiles, [{ id: 'robin', name: 'Robin', avatar_key: 'avatar-1', theme_color: null }])
  client.setQueryData(queryKeys.catalogs, [])
  client.setQueryData(queryKeys.lists, [])
  client.setQueryData(queryKeys.browseLayout, { pages: { home: { order: [], hidden: [] } } })
  const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  // Leaving the page writes the copy straight away.
  const saved = () => {
    document.dispatchEvent(new Event('visibilitychange'))
    const { entries } = JSON.parse(localStorage.getItem(LAST_VISIT_KEY)!) as { entries: [string[], number, { media_id: string }[]][] }
    return entries.find(([head]) => head[0] === 'continue-watching')![2].map(item => item.media_id)
  }
  try {
    setup(vi.fn().mockResolvedValue(null), client)
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Synthetic one from Continue Watching' }))
    await screen.findByRole('button', { name: 'Undo' })
    expect(saved()).toEqual(['two'])
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await screen.findByRole('button', { name: 'Continue Synthetic one' })
    expect(saved()).toEqual(['one', 'two'])
  } finally { stop(); hidden.mockRestore(); useAppStore.getState().setToken(null) }
})

it('asks for new episodes again after an episode is marked as watched', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const library = queryKeys.episodeLibrary('')
  client.setQueryData(library, { items: [], truncated: false })
  setup(vi.fn().mockResolvedValue({}), client, 'series')
  await userEvent.click(await screen.findByRole('button', { name: 'Mark Synthetic one as watched' }))
  await waitFor(() => expect(client.getQueryState(library)?.isInvalidated).toBe(true))
})
