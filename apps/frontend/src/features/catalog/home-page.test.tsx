import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ApiListResponse, BrowseLayout, CatalogEntry, ContinueWatchingItem, UserList } from '@/api/types'

import { queryKeys } from '@/api/queries'
import { HomePage } from './home-page'

const apiRequestMock = vi.fn()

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

vi.mock('@tanstack/react-router', async original => ({ ...await original<object>(), Link: ({ children }: { children: React.ReactNode }) => <a href="#all">{children}</a> }))

const emptyCatalogs: ApiListResponse<CatalogEntry> = { items: [] }
const emptyContinueWatching: ApiListResponse<ContinueWatchingItem> = { items: [] }
const emptyLists: ApiListResponse<UserList> = { items: [] }
const emptyBrowseLayout: BrowseLayout = {
  pages: {
    home: { order: [], hidden: [] },
  },
}

function renderHomePage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <HomePage onOpenMedia={() => {}} onOpenAddons={() => {}} />
    </QueryClientProvider>,
  )
}

afterEach(() => {
  apiRequestMock.mockReset()
})

describe('HomePage loading and state transitions', () => {
  it('shows home skeleton instead of text loading label while queries are loading', () => {
    apiRequestMock.mockImplementation(() => new Promise(() => {}))

    renderHomePage()

    expect(screen.getByLabelText('Loading home page')).toBeInTheDocument()
    expect(screen.queryByText(/^Loading$/i)).not.toBeInTheDocument()
  })

  it('shows error state when a home query fails', async () => {
    apiRequestMock.mockImplementation((path: string) => {
      if (path === '/api/catalogs') return Promise.reject(new Error('catalogs failed'))
      if (path === '/api/continue-watching?limit=12') return Promise.resolve(emptyContinueWatching)
      if (path === '/api/lists') return Promise.resolve(emptyLists)
      if (path === '/api/settings/browse-layout') return Promise.resolve(emptyBrowseLayout)
      return Promise.resolve({ responses: [] })
    })

    renderHomePage()

    await waitFor(() => {
      expect(screen.getByText('Couldn’t load catalogs')).toBeInTheDocument()
    })
    // A failed request is not an empty account.
    expect(screen.queryByText('Add an addon to get started')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('shows setup empty state when loading completes without content', async () => {
    apiRequestMock.mockImplementation((path: string) => {
      if (path === '/api/catalogs') return Promise.resolve(emptyCatalogs)
      if (path === '/api/continue-watching?limit=12') return Promise.resolve(emptyContinueWatching)
      if (path === '/api/lists') return Promise.resolve(emptyLists)
      if (path === '/api/settings/browse-layout') return Promise.resolve(emptyBrowseLayout)
      return Promise.resolve({ responses: [] })
    })

    renderHomePage()

    await waitFor(() => {
      expect(screen.getByText('Add an addon to get started')).toBeInTheDocument()
    })
  })

  it('keeps the loading layout while only part of the home configuration is available', async () => {
    apiRequestMock.mockImplementation((path: string) => {
      if (path === '/api/catalogs') return Promise.resolve(emptyCatalogs)
      if (path === '/api/continue-watching?limit=12') return Promise.resolve(emptyContinueWatching)
      if (path === '/api/lists') return new Promise(() => {})
      if (path === '/api/settings/browse-layout') return Promise.resolve(emptyBrowseLayout)
      return Promise.resolve({ responses: [] })
    })

    renderHomePage()

    await waitFor(() => {
      expect(screen.getByLabelText('Loading home page')).toBeInTheDocument()
    })
  })
})

it('leads a new account to addons, though it has a list for saved titles', async () => {
  apiRequestMock.mockImplementation(async (path: string) => path === '/api/lists' ? { items: [{ id: 'saved', name: 'Saved', is_default: true }] } : path === '/api/settings/browse-layout' ? emptyBrowseLayout : { items: [] })
  renderHomePage()
  expect(await screen.findByText('Add an addon to get started')).toBeInTheDocument()
})

describe('when part of Home fails', () => {
  const poster = (name: string) => screen.findByRole('button', { name: `Open ${name}` })
  const retries = () => screen.getAllByRole('button', { name: 'Try again' })
  const down = new Set<string>()
  let client: QueryClient
  function home() {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    apiRequestMock.mockImplementation(async (path: string) => {
      if ([...down].some(part => path.startsWith(part))) throw new Error('Down')
      if (path === '/api/catalogs') return { items: ['one', 'two'].map(id => ({ addon_id: 'a', addon_name: 'Example', catalog: { type: 'movie', id, name: `Row ${id}` } })) }
      if (path.startsWith('/api/catalog/')) { const id = /movie\/([^?]+)/.exec(path)![1]; return { responses: [{ addon_id: 'a', response: { metas: [{ id, type: 'movie', name: `Film ${id}` }] } }] } }
      if (path.startsWith('/api/continue-watching')) return { items: [{ media_type: 'movie', media_id: 'half', video_id: null, watched: false, position_seconds: 60, duration_seconds: 600, updated_at: '2030-01-01' }] }
      if (path.startsWith('/api/meta/')) return { responses: [{ addon_id: 'a', response: { meta: { id: 'half', type: 'movie', name: 'Half seen' } } }] }
      if (path === '/api/lists') return { items: [{ id: 'mine', name: 'Mine' }, { id: 'ours', name: 'Ours' }] }
      if (path.startsWith('/api/lists/')) { const id = path.split('/')[3]; return { items: [{ id, media_type: 'movie', media_id: id, title: `Saved ${id}`, meta: null }] } }
      if (path === '/api/settings/browse-layout') return { pages: { home: { order: [], hidden: [] } }, hero: { source: 'first', rotate: false, hidden: true } }
      return { items: [] }
    })
    return render(<QueryClientProvider client={client}><HomePage onOpenMedia={() => {}} onOpenAddons={() => {}} /></QueryClientProvider>)
  }
  /** Continue Watching is asked for four times before it counts as failed. */
  const giveUp = () => act(() => vi.advanceTimersByTimeAsync(8000))
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }) })
  afterEach(() => { vi.useRealTimers(); down.clear(); onlineManager.setOnline(true) })

  it.each([
    ['/api/catalogs', ['Saved mine', 'Saved ours'], 'Couldn’t load catalogs', 'Film one'],
    ['/api/lists', ['Film one', 'Film two'], 'Couldn’t load your lists', 'Saved mine'],
    ['/api/lists/mine', ['Film one', 'Film two', 'Saved ours'], 'Couldn’t load', 'Saved mine'],
    ['/api/catalog/movie/one', ['Film two', 'Saved mine', 'Saved ours'], 'Couldn’t load', 'Film one'],
    ['/api/settings/browse-layout', ['Film one', 'Film two', 'Saved mine'], 'Couldn’t load your layout', null],
  ])('keeps the rest, and tries only that again: %s', async (path, kept, says, back) => {
    down.add(path); home()
    for (const name of kept) expect(await poster(name)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue Half seen' })).toBeInTheDocument()
    expect((await screen.findByRole('alert')).textContent).toBe(`${says}Try again`)
    const before = apiRequestMock.mock.calls.length; down.clear()
    await userEvent.click(retries()[0])
    if (back) expect(await poster(back)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(apiRequestMock.mock.calls[before][0]).toMatch(new RegExp(`^${path}`))
  })
  it('says so where Continue Watching would be, not above everything', async () => {
    down.add('/api/continue-watching'); home()
    // The rest does not wait for it.
    expect(await poster('Film one')).toBeInTheDocument()
    const panel = screen.getByRole('region', { name: 'Continue Watching' }); await giveUp()
    down.clear(); await userEvent.click(await within(panel).findByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: 'Continue Half seen' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it('says it once when nothing answers', async () => {
    down.add('/api/'); home(); await giveUp()
    expect((await screen.findByRole('alert')).textContent).toBe('Couldn’t load HomeTry again')
    down.clear(); await userEvent.click(retries()[0])
    expect(await poster('Film one')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue Half seen' })).toBeInTheDocument()
  })
  it('keeps everything on screen, and says nothing, when loading it again fails', async () => {
    home(); await poster('Film one'); await poster('Saved mine')
    down.add('/api/'); const again = act(() => client.refetchQueries()); await giveUp(); await again
    expect(client.getQueryState(queryKeys.catalogs)?.status).toBe('error')
    for (const name of ['Film one', 'Film two', 'Saved mine', 'Saved ours']) expect(await poster(name)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it('does not take being offline for a new account', async () => {
    onlineManager.setOnline(false); home()
    expect((await screen.findByRole('alert')).textContent).toBe('Couldn’t load HomeTry again')
    expect(screen.queryByText('Add an addon to get started')).toBeNull()
    act(() => onlineManager.setOnline(true))
    expect(await poster('Film one')).toBeInTheDocument()
  })
})
