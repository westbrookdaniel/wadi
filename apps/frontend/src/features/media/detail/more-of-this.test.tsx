import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { MediaPreview } from '@/api/types'
import { TooltipProvider } from '@/components/ui/tooltip'
import { MoreOfThis } from './more-of-this'

const request = vi.fn()
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => request(...args), ApiError: class extends Error {} }))
let arrive: () => void
beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', class { constructor(seen: (entries: unknown[]) => void) { arrive = () => act(() => seen([{ isIntersecting: true }])) } observe() {} disconnect() {} })
})
afterEach(() => { cleanup(); request.mockReset(); vi.unstubAllGlobals() })

const title = (id: string, type = 'movie') => ({ id, type, name: `The ${id}` })
const film = (cast: unknown = ['Ana Example', 'Bo Sample Smith', 'Cher']): MediaPreview => ({ id: 'one', type: 'movie', name: 'One', raw: { cast } })
function show(media = film()) {
  const onOpenMedia = vi.fn()
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider><MoreOfThis media={media} onOpenMedia={onOpenMedia} /></TooltipProvider></QueryClientProvider>)
  return onOpenMedia
}

it('asks for nothing until the viewer comes near, then shows posters with names', async () => {
  request.mockResolvedValue({ items: [title('kite'), title('lamp', 'series')] })
  const onOpenMedia = show()
  expect(screen.getByRole('region', { name: 'More like this' })).toHaveAttribute('aria-busy', 'true'); expect(request).not.toHaveBeenCalled()
  arrive()
  await userEvent.click(await screen.findByRole('button', { name: 'Open The lamp' }))
  expect(request).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^\/api\/titles\/movie\/one\/similar\?day=\d{4}-\d\d-\d\d$/), expect.anything())
  expect(onOpenMedia).toHaveBeenCalledWith(expect.objectContaining({ id: 'lamp', type: 'series' }))
})
it('leaves out what there is nothing for', async () => {
  request.mockResolvedValue({ items: [] }); show(film([])); arrive()
  await waitFor(() => expect(screen.queryByRole('region')).toBeNull())
  cleanup(); request.mockRejectedValue(new Error('An older server')); show(); arrive()
  await waitFor(() => expect(screen.queryByRole('region', { name: 'More like this' })).toBeNull()); expect(screen.getByRole('region', { name: 'Cast' })).toBeInTheDocument()
})
it('shows people by their initials, at most eight', () => {
  show(film(['Ana Example', 'Bo Sample Smith', 'Cher', 'Ana Example', ...Array.from({ length: 9 }, (_, index) => `Extra ${index}`)]))
  const people = within(screen.getByRole('region', { name: 'Cast' })).getAllByRole('button')
  expect(people).toHaveLength(8); expect(people.slice(0, 3).map(person => person.textContent)).toEqual(['AEAna Example', 'BSBo Sample Smith', 'CCher'])
  expect(screen.getByRole('button', { name: 'Ana Example' })).toBeInTheDocument()
})
it('opens what a person is in, without this title, asking on until it has them all', async () => {
  request.mockResolvedValueOnce({ items: [title('kite'), title('one')], pending: 9, failed: false }).mockResolvedValue({ items: [title('moth'), title('kite')], pending: 0, failed: false })
  const onOpenMedia = show()
  await userEvent.click(screen.getByRole('button', { name: 'Ana Example' }))
  const dialog = await screen.findByRole('dialog', { name: 'Ana Example' }), names = () => within(dialog).queryAllByRole('button', { name: /^Open/ }).map(item => item.getAttribute('aria-label'))
  // Those already on screen keep their place.
  await waitFor(() => expect(names()).toEqual(['Open The kite', 'Open The moth'])); expect(request).toHaveBeenCalledTimes(2)
  await userEvent.click(within(dialog).getByRole('button', { name: 'Open The moth' })); expect(onOpenMedia).toHaveBeenCalledWith(expect.objectContaining({ id: 'moth' }))
})
it('stops asking after a few turns, and gives the focus back', async () => {
  request.mockResolvedValue({ items: [], pending: 5, failed: false }); show()
  await userEvent.click(screen.getByRole('button', { name: 'Cher' }))
  expect(await screen.findByText('Nothing else found.')).toBeInTheDocument(); expect(request).toHaveBeenCalledTimes(5)
  await userEvent.keyboard('{Escape}'); await waitFor(() => expect(screen.getByRole('button', { name: 'Cher' })).toHaveFocus())
})
it('says so when it stops halfway, and keeps what it found', async () => {
  request.mockResolvedValueOnce({ items: [], pending: 9, failed: false }).mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({ items: [title('kite')], pending: 9, failed: false }).mockRejectedValue(new Error('Offline')); show()
  await userEvent.click(screen.getByRole('button', { name: 'Cher' })); await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(request).toHaveBeenCalledTimes(4))
  const found = await screen.findByRole('button', { name: 'Open The kite' }); await waitFor(() => expect(found.closest('[aria-busy]')).toBeNull())
})
it('can try again when no addon answered', async () => {
  request.mockResolvedValueOnce({ items: [], pending: 0, failed: true }).mockResolvedValue({ items: [title('kite')], pending: 0, failed: false }); show()
  await userEvent.click(screen.getByRole('button', { name: 'Cher' })); await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('button', { name: 'Open The kite' })).toBeInTheDocument()
})
