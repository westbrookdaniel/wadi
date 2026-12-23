import { act, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { OpeningScreen, type OpeningState } from './opening-screen'

vi.mock('@/api/client', () => ({ apiRequest: async () => ({ items: [] }), ApiError: Error }))
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const base: OpeningState = { active: true, phase: 'source', message: null, stream: { url: 'https://example.invalid/film.mkv', name: 'Comet' } }
function show(state: OpeningState = base, raw: Record<string, unknown> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const page = (next: OpeningState) => <QueryClientProvider client={client}><OpeningScreen open={next.active} state={next} playsHere media={{ id: 'film', type: 'movie', name: 'The Long Tide', raw }} target={{ mediaType: 'movie', mediaId: 'film', videoId: null }} onBack={() => {}} onChangeSource={() => {}} /></QueryClientProvider>
  const view = render(page(state))
  return { set: (next: OpeningState) => view.rerender(page(next)) }
}
const status = () => screen.getByRole('status', { name: 'Loading stream' })
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

it('stays quiet for three seconds, counting across phases', async () => {
  const view = show({ ...base, phase: 'position' })
  await pass(2000)
  view.set(base)
  await pass(900)
  expect(status()).toBeEmptyDOMElement()
  await pass(200)
  expect(status()).not.toBeEmptyDOMElement()
})

it('shows a recovery message at once', () => {
  const view = show()
  view.set({ ...base, message: "MediaFusion didn't respond, so we're trying Comet" })
  expect(status()).toHaveTextContent("MediaFusion didn't respond, so we're trying Comet")
})

it('takes no input while it fades, then leaves', async () => {
  const view = show()
  view.set({ ...base, active: false })
  expect(document.querySelector('.opening-screen')).toHaveAttribute('inert')
  await pass(500)
  expect(document.querySelector('.opening-screen')).toBeNull()
})

it('falls back from a broken logo to the title', () => {
  show(base, { logo: 'https://example.invalid/logo.png' })
  expect(screen.queryByRole('heading')).toBeNull()
  fireEvent.error(screen.getByRole('img', { name: 'The Long Tide' }))
  expect(screen.getByRole('heading', { name: 'The Long Tide' })).toBeInTheDocument()
})
