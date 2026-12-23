import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { DiscoverPage } from './discover-page'

const request = vi.fn()
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => request(...args), ApiError: class extends Error {} }))
afterEach(() => { cleanup(); request.mockReset() })

it('commits a typed filter once, replacing the current history entry', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  request.mockImplementation((path: string) => Promise.resolve(path === '/api/catalogs' ? { items: [{ addon_id: 'a', addon_name: 'Synthetic', catalog: { type: 'movie', id: 'c', name: 'Films', extra: [{ name: 'director' }] } }] } : { items: [], responses: [] }))
  const onChange = vi.fn()
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><DiscoverPage search={{}} onChange={onChange} onOpenMedia={() => {}} /></QueryClientProvider>)
  await userEvent.type(await screen.findByRole('textbox', { name: 'Director' }), 'Name')
  await waitFor(() => expect(onChange).toHaveBeenCalledOnce())
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ filters: { director: 'Name' } }), { replace: true })
})
