import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ApiListResponse, ListItem, UserList } from '@/api/types'
import { useAppStore } from '@/store/app-store'
import { WatchlistsPage } from './watchlists-page'

const openDialogMock = vi.hoisted(() => vi.fn())
const apiRequestMock = vi.fn()

vi.mock('@/components/dialogs', () => ({
  useDialogManager: () => ({
    openDialog: openDialogMock,
  }),
}))

vi.mock('@/api/client', () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
  ApiError: class ApiError extends Error {
    status: number
    constructor(status: number, message: string) {
      super(message)
      this.status = status
    }
  },
}))

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <WatchlistsPage onOpenMedia={() => {}} />
    </QueryClientProvider>,
  )
}

describe('WatchlistsPage dialog flows', () => {
  it('opens global create-list dialog from selector and creates a list', async () => {
    const user = userEvent.setup()
    useAppStore.setState({ selectedListId: null })
    openDialogMock.mockResolvedValue({ action: 'confirm', name: 'Weekend' })

    const lists: ApiListResponse<UserList> = {
      items: [
        {
          id: 'saved-list',
          name: 'Saved',
          is_default: true,
          description: null,
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        },
      ],
    }
    const emptyItems: ApiListResponse<ListItem> = { items: [] }

    apiRequestMock.mockImplementation((path: string, options?: { method?: string }) => {
      if (path === '/api/lists' && !options?.method) return Promise.resolve(lists)
      if (path === '/api/lists/saved-list/items') return Promise.resolve(emptyItems)
      if (path === '/api/lists' && options?.method === 'POST') {
        return Promise.resolve({
          id: 'list-weekend',
          name: 'Weekend',
          is_default: false,
          description: null,
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        })
      }
      if (path === '/api/lists/list-weekend/items') return Promise.resolve(emptyItems)
      return Promise.resolve({ items: [] })
    })

    renderPage()

    await user.click(await screen.findByRole('button', { name: 'New list' }))

    await waitFor(() => {
      expect(openDialogMock).toHaveBeenCalledWith('watchlistCreate', {})
      expect(apiRequestMock).toHaveBeenCalledWith(
        '/api/lists',
        expect.objectContaining({ method: 'POST', body: { name: 'Weekend', description: null } }),
      )
    })
  })
})

describe('when a list cannot be loaded', () => {
  const down = new Set<string>()
  const open = () => {
    apiRequestMock.mockImplementation(async (path: string) => {
      if (down.has(path)) throw new Error('Down')
      return path === '/api/lists' ? { items: [{ id: 'saved', name: 'Saved', is_default: true }] } : { items: [{ id: 'one', media_type: 'movie', media_id: 'one', title: 'Synthetic film', meta: null }] }
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={client}><WatchlistsPage onOpenMedia={() => {}} /></QueryClientProvider>)
    return client
  }
  afterEach(() => down.clear())
  it.each([['/api/lists', 'Couldn’t load your lists'], ['/api/lists/saved/items', 'Couldn’t load this list']])('says which, and tries it again: %s', async (path, says) => {
    down.add(path); open()
    expect((await screen.findByRole('alert')).textContent).toBe(`${says}Try again`); expect(screen.queryByText('This list is empty')).toBeNull()
    down.clear(); await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: /Synthetic film/ })).toBeInTheDocument()
  })
  it('keeps what is on screen, and says nothing, when loading it again fails', async () => {
    const client = open(); await screen.findByRole('button', { name: /Synthetic film/ })
    down.add('/api/lists').add('/api/lists/saved/items'); await act(async () => { await client.refetchQueries(); await new Promise(done => setTimeout(done, 20)) })
    expect(screen.getByRole('button', { name: /Synthetic film/ })).toBeInTheDocument(); expect(screen.queryByRole('alert')).toBeNull()
  })
})
