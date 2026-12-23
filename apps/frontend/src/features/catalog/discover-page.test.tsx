import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { useState } from 'react'
import type { DiscoverSearch } from './discover'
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

function setup(initial: DiscoverSearch = {}) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  request.mockImplementation((path: string) => Promise.resolve(path === '/api/catalogs'
    ? { items: [{ addon_id: 'a', addon_name: 'Synthetic', catalog: { type: 'movie', id: 'c', name: 'Films', extra: [{ name: 'director' }, { name: 'cast' }] } }] }
    : { items: [], responses: [{ addon_id: 'a', response: { metas: path.startsWith('/api/catalog/') ? [{ id: 'film', type: 'movie', name: 'Synthetic film' }] : [] } }] }))
  const steps: unknown[] = []
  const Page = () => {
    const [search, setSearch] = useState(initial)
    return <>
      <button onClick={() => setSearch({})}>Reset</button>
      <DiscoverPage search={search} onChange={next => { steps.push(next.filters); setSearch(next) }} onOpenMedia={media => steps.push(media.id)} />
    </>
  }
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page /></QueryClientProvider>)
  return steps
}

it('keeps both filters when a second one is typed before the first is sent', async () => {
  const steps = setup()
  await userEvent.type(await screen.findByRole('textbox', { name: 'Director' }), 'Ann')
  await userEvent.type(screen.getByRole('textbox', { name: 'Cast' }), 'Bob')
  await waitFor(() => expect(steps.at(-1)).toEqual({ director: 'Ann', cast: 'Bob' }))
})

it('sends a filter still being typed before opening a title, so Back returns to it', async () => {
  const steps = setup()
  const card = await screen.findByRole('button', { name: /Synthetic film/ })
  fireEvent.change(screen.getByRole('textbox', { name: 'Director' }), { target: { value: 'Ann' } })
  fireEvent.click(card)
  expect(steps).toEqual([{ director: 'Ann' }, 'film'])
})

it('shows the filter in use after it changes from outside, such as with Back', async () => {
  setup({ filters: { director: 'Ann' } })
  const input = await screen.findByRole('textbox', { name: 'Director' })
  expect(input).toHaveValue('Ann')
  await userEvent.click(screen.getByRole('button', { name: 'Reset' }))
  await waitFor(() => expect(input).toHaveValue(''))
})
