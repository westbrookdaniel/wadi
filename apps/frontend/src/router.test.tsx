import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DialogManagerProvider } from '@/components/dialogs'
import { ToastProvider } from '@/components/ui/toast'
import { TooltipProvider } from '@/components/ui/tooltip'
import { savePlaybackSession } from '@/features/media/detail/playback-session'
import { useAppStore } from '@/store/app-store'
import { router } from './router'

const request = vi.fn()
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => request(...args), ApiError: class extends Error {} }))

const answers: Record<string, unknown> = {
  '/api/auth/me': { id: 'user', email: 'viewer@example.test' },
  '/api/profiles': { items: [{ id: 'robin', name: 'Robin', avatar_key: 'avatar-1', theme_color: null }] },
  '/api/lists': { items: [] },
  '/api/catalogs': { items: [{ addon_id: 'a', addon_name: 'Synthetic', catalog: { type: 'movie', id: 'c', name: 'Films', extra: [{ name: 'director' }] } }] },
}
beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  useAppStore.getState().setToken('session')
  useAppStore.getState().setActiveProfileId('robin')
  // Anything without an answer stays pending, as on a slow connection.
  request.mockImplementation((path: string) => path in answers ? Promise.resolve(answers[path])
    : path.startsWith('/api/catalog/') ? Promise.resolve({ responses: [{ addon_id: 'a', response: { metas: [{ id: 'film', type: 'movie', name: 'Synthetic film' }] } }] })
    : new Promise(() => {}))
})
afterEach(() => { cleanup(); useAppStore.getState().setToken(null) })

const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TooltipProvider><ToastProvider><DialogManagerProvider><RouterProvider router={router} /></DialogManagerProvider></ToastProvider></TooltipProvider></QueryClientProvider>)

it('never presents a stand-in as the name of a film that is still loading', async () => {
  const playback = savePlaybackSession({ url: 'https://example.invalid/film.mkv', name: 'Synthetic source' }, { mediaType: 'movie', mediaId: 'film', videoId: null })
  await act(() => router.navigate({ to: '/media/$type/$id', params: { type: 'movie', id: 'film' }, search: { playback } }))
  show()
  await waitFor(() => expect(document.querySelector('.opening-screen')).toBeInTheDocument())
  expect(document.querySelector('.opening-title')).toBeEmptyDOMElement()
})

it('returns to a filter typed just before a title was opened', async () => {
  await act(() => router.navigate({ to: '/discover', search: { type: 'movie' } }))
  show()
  const card = await screen.findByRole('button', { name: /Synthetic film/ })
  fireEvent.change(screen.getByRole('textbox', { name: 'Director' }), { target: { value: 'Ann' } })
  fireEvent.click(card)
  await waitFor(() => expect(router.state.location.pathname).toBe('/media/movie/film'))
  expect((router.state.location.search as { from: string }).from).toContain('Ann')
  act(() => router.history.back())
  expect(await screen.findByRole('textbox', { name: 'Director' })).toHaveValue('Ann')
})
