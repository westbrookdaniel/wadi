import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ApiListResponse, ApiResponses, CatalogEntry, MediaPreview } from '@/api/types'

import { SearchPage } from './search-page'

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

function renderSearchPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })

  return Object.assign(render(
    <QueryClientProvider client={queryClient}>
      <SearchPage onOpenMedia={() => {}} />
    </QueryClientProvider>,
  ), { queryClient })
}

function catalogEntry(id: string): CatalogEntry {
  return {
    addon_id: `addon-${id}`,
    addon_name: `Addon ${id}`,
    catalog: {
      type: 'movie',
      id,
      extra: [{ name: 'search' }],
    },
  }
}

function media(name: string, id: string): MediaPreview {
  return { id, type: 'movie', name, raw: {} }
}

afterEach(() => {
  onlineManager.setOnline(true)
  apiRequestMock.mockReset()
})

describe('SearchPage fuzzy ranking', () => {
  it('re-ranks merged catalog results by fuzzy relevance', async () => {
    const catalogs: ApiListResponse<CatalogEntry> = { items: [catalogEntry('a'), catalogEntry('b')] }
    const catalogA: ApiResponses<{ metas?: unknown[] }> = {
      responses: [{ addon_id: 'addon-a', response: { metas: [media('Zoolander', 'z1')] } }],
    }
    const catalogB: ApiResponses<{ metas?: unknown[] }> = {
      responses: [{ addon_id: 'addon-b', response: { metas: [media('Interstellar', 'i1')] } }],
    }

    apiRequestMock.mockImplementation((path: string) => {
      if (path === '/api/catalogs') return Promise.resolve(catalogs)
      if (path.includes('/api/catalog/movie/a')) return Promise.resolve(catalogA)
      if (path.includes('/api/catalog/movie/b')) return Promise.resolve(catalogB)
      return Promise.resolve({ responses: [] })
    })

    renderSearchPage()
    await userEvent.type(screen.getByPlaceholderText('Search'), 'interstllr')

    await waitFor(() => {
      const titles = screen.getAllByRole('heading', { level: 3 })
      expect(titles[0]).toHaveTextContent('Interstellar')
      expect(screen.queryByText('No results found')).not.toBeInTheDocument()
    })
  })

  it('keeps unmatched results visible after matched results', async () => {
    const catalogs: ApiListResponse<CatalogEntry> = { items: [catalogEntry('a')] }
    const catalogA: ApiResponses<{ metas?: unknown[] }> = {
      responses: [{ addon_id: 'addon-a', response: { metas: [media('Interstellar', 'i1')] } }],
    }

    apiRequestMock.mockImplementation((path: string) => {
      if (path === '/api/catalogs') return Promise.resolve(catalogs)
      if (path.includes('/api/catalog/movie/a')) return Promise.resolve(catalogA)
      return Promise.resolve({ responses: [] })
    })

    renderSearchPage()
    await userEvent.type(screen.getByPlaceholderText('Search'), 'zzzzzzzz')

    await waitFor(() => {
      expect(screen.getByText('Interstellar')).toBeInTheDocument()
      expect(screen.queryByText('No results found')).not.toBeInTheDocument()
    })
  })

  it('preserves loading and error states', async () => {
    apiRequestMock.mockImplementation((path: string) => {
      if (path === '/api/catalogs') return Promise.reject(new Error('network error'))
      return Promise.resolve({ responses: [] })
    })

    renderSearchPage()

    expect(screen.getByLabelText('Loading searchable catalogs')).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByText('Couldn’t load catalogs')).toBeInTheDocument()
    })
  })
})

describe('when part of a search fails', () => {
  const down = new Set<string>()
  const search = (query: string) => {
    apiRequestMock.mockImplementation(async (path: string) => {
      if ([...down].some(part => path.startsWith(part))) throw new Error('Down')
      if (path === '/api/catalogs') return { items: [catalogEntry('a'), catalogEntry('b')] }
      const id = /\/api\/catalog\/movie\/(.)/.exec(path)?.[1]
      return { responses: id ? [{ addon_id: id, response: { metas: [media(`Harbour ${id}`, id)] } }] : [] }
    })
    const view = renderSearchPage()
    const box = screen.getByPlaceholderText('Search')
    return userEvent.clear(box).then(() => userEvent.type(box, query)).then(() => view)
  }
  const alert = async () => (await screen.findByRole('alert')).textContent
  afterEach(() => down.clear())

  it('keeps what the others found, and asks only that one again', async () => {
    down.add('/api/catalog/movie/a'); await search('harbour')
    expect(await alert()).toBe('Couldn’t search every catalogTry again')
    expect(screen.getByText('Harbour b')).toBeInTheDocument()
    const before = apiRequestMock.mock.calls.length; down.clear()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Harbour a')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(apiRequestMock.mock.calls.length).toBe(before + 1)
  })
  it.each([['the catalogs', '/api/catalogs', 'Couldn’t load catalogsTry again'], ['every search', '/api/catalog/', 'Couldn’t searchTry again']])('never says there are no results when %s failed', async (_, path, says) => {
    down.add(path); await search('harbour')
    expect(await alert()).toBe(says)
    await new Promise(done => setTimeout(done, 400))
    expect(screen.queryByText('No results found')).toBeNull()
    expect(screen.queryByText('0 results')).toBeNull()
    expect(screen.queryByText('No searchable catalogs')).toBeNull()
  })
  it('keeps the results when the same search fails later', async () => {
    const { queryClient } = await search('harbour'); await screen.findByText('Harbour a')
    down.add('/api/'); await act(async () => { await queryClient.refetchQueries(); await new Promise(done => setTimeout(done, 20)) })
    expect(screen.getByText('Harbour a')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it('does not take being offline for finding nothing', async () => {
    const { queryClient } = await search('h'); await waitFor(() => expect(queryClient.isFetching()).toBe(0))
    onlineManager.setOnline(false); await userEvent.type(screen.getByPlaceholderText('Search'), 'quay')
    expect(await alert()).toBe('Couldn’t searchTry again')
    expect(screen.queryByText('No results found')).toBeNull()
    act(() => onlineManager.setOnline(true))
    expect(await screen.findByText('Harbour a')).toBeInTheDocument()
  })
})
