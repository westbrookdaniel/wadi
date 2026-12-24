import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import type { MediaPreview } from '@/api/types'
import { TooltipProvider } from '@/components/ui/tooltip'
import { TitleActions } from './title-actions'

const request = vi.fn()
const openDialog = vi.hoisted(() => vi.fn())
vi.mock('@/components/dialogs', () => ({ useDialogManager: () => ({ openDialog }) }))
vi.mock('@/api/client', () => ({ apiRequest: (...args: unknown[]) => request(...args), ApiError: class extends Error {} }))
afterEach(() => { cleanup(); request.mockReset() })

const film: MediaPreview = { id: 'one', type: 'movie', name: 'Paper Moonlight', raw: { id: 'one' } }
/** A server with two lists that remembers what is in them. */
function serve(fails = false) {
  const lists = [{ id: 'saved', name: 'Saved', is_default: true }, { id: 'rainy', name: 'Rainy evenings', is_default: false }], items: Record<string, Array<{ id: string; media_type: string; media_id: string }>> = { saved: [], rainy: [] }
  let watched = false
  request.mockImplementation(async (path: string, options?: { method?: string; body: Record<string, string> }) => {
    if (options?.method && fails) throw new Error('You’re offline')
    const [, list, item] = /^\/api\/lists\/(\w+)\/items(?:\/(\w+))?/.exec(path) ?? []
    if (path === '/api/lists') { if (options?.method) { const made = { id: 'made', name: options.body.name, is_default: false }; lists.push(made); items.made = []; return made } return { items: [...lists] } }
    if (options?.method === 'POST') { items[list].push({ id: 'item', media_type: options.body.media_type, media_id: options.body.media_id }); return {} }
    if (options?.method === 'DELETE') { items[list] = items[list].filter(row => row.id !== item); return null }
    if (list) return { items: [...items[list]] }
    if (path === '/api/watch-state') watched = Boolean(options?.body.watched)
    const state = { media_type: 'movie', media_id: 'one', video_id: null, watched, position_seconds: 0, duration_seconds: null, updated_at: null }
    return path === '/api/watch-state' ? state : { items: watched ? [state] : [] }
  })
  return items
}
const show = (props: Partial<Parameters<typeof TitleActions>[0]> = {}) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TooltipProvider><TitleActions media={film} {...props} /></TooltipProvider></QueryClientProvider>)
const button = (name: string) => screen.getByRole('button', { name })
const more = () => userEvent.click(button('Options for Paper Moonlight'))

it('puts a title in the viewer’s list and takes it out, keeping the focus', async () => {
  const items = serve(); show()
  await waitFor(() => expect(button('My list')).toBeEnabled()); expect(button('My list')).toHaveAttribute('aria-pressed', 'false')
  await userEvent.click(button('My list'))
  await waitFor(() => expect(items.saved).toHaveLength(1)); expect(button('My list')).toHaveAttribute('aria-pressed', 'true'); expect(button('My list')).toHaveFocus()
  await waitFor(() => expect(button('My list')).not.toHaveAttribute('aria-disabled')); await userEvent.click(button('My list'))
  await waitFor(() => expect(items.saved).toHaveLength(0)); expect(button('My list')).toHaveAttribute('aria-pressed', 'false')
})
it('stores the full details of a title saved before they have loaded, once', async () => {
  serve(); let loaded!: (media: MediaPreview) => void
  show({ loadDetails: () => new Promise(resolve => { loaded = resolve }) })
  await waitFor(() => expect(button('My list')).toBeEnabled())
  await userEvent.click(button('My list')); await userEvent.click(button('My list'))
  const posts = () => request.mock.calls.filter(([, options]) => options?.method === 'POST')
  expect(posts()).toHaveLength(0); expect(button('My list')).toHaveAttribute('aria-pressed', 'true')
  loaded({ ...film, raw: { id: 'one', cast: ['Someone'] } })
  await waitFor(() => expect(posts()).toEqual([['/api/lists/saved/items', expect.objectContaining({ body: expect.objectContaining({ meta: { id: 'one', cast: ['Someone'] } }) })]]))
})
it('marks a film watched with a button that says so', async () => {
  serve(); show()
  await waitFor(() => expect(button('Watched')).toBeEnabled())
  await userEvent.click(button('Watched')); await waitFor(() => expect(button('Watched')).toHaveAttribute('aria-pressed', 'true'))
  // Pressing closes it, so point at it again.
  await userEvent.unhover(button('Watched')); await userEvent.hover(button('Watched')); expect(await screen.findByRole('tooltip', {}, { timeout: 3000 })).toHaveTextContent('Mark unwatched')
  cleanup(); show({ media: { ...film, type: 'series' } }); expect(screen.queryByRole('button', { name: 'Watched' })).toBeNull()
})
it('has the other lists behind the menu, ticked when it is in them', async () => {
  const items = serve(); show()
  await waitFor(() => expect(button('My list')).toBeEnabled()); await more()
  expect([...screen.getByRole('menu').children].map(item => item.textContent)).toEqual(['Rainy evenings', 'New list'])
  await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Rainy evenings' })); await waitFor(() => expect(items.rainy).toHaveLength(1))
  await waitFor(() => expect(button('My list')).not.toHaveAttribute('aria-disabled')); await more()
  expect(screen.getByRole('menuitemcheckbox', { name: 'Rainy evenings' })).toBeChecked()
})
it('starts a new list with it', async () => {
  const items = serve(); openDialog.mockResolvedValue({ action: 'confirm', name: 'Queue' }); show()
  await waitFor(() => expect(button('My list')).toBeEnabled()); await more(); await userEvent.click(screen.getByRole('menuitem', { name: 'New list' }))
  await waitFor(() => expect(items.made).toHaveLength(1)); expect(openDialog).toHaveBeenCalledWith('watchlistCreate', {})
})
it('makes a channel like it, where that means something', async () => {
  serve(); const onMakeChannel = vi.fn(); show({ onMakeChannel })
  await waitFor(() => expect(button('My list')).toBeEnabled()); await more(); await userEvent.click(screen.getByRole('menuitem', { name: 'Make a channel like this' }))
  await waitFor(() => expect(onMakeChannel).toHaveBeenCalledOnce())
})
it('says when a list could not be changed', async () => {
  serve(true); show()
  await waitFor(() => expect(button('My list')).toBeEnabled()); await userEvent.click(button('My list'))
  expect(await screen.findByRole('alert')).toHaveTextContent('You’re offline'); expect(button('My list')).toHaveAttribute('aria-pressed', 'false')
})
