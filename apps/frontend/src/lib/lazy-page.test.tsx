import { fireEvent, render, screen } from '@testing-library/react'
import { Component, Suspense, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { lazyPage, retryPages } from './lazy-page'

const reload = vi.fn()
beforeEach(() => { sessionStorage.clear(); reload.mockClear(); vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks(); setBuild(undefined) })
const setBuild = (buildId?: string) => { (window as { __NEXT_DATA__?: unknown }).__NEXT_DATA__ = buildId && { buildId } }
class Boundary extends Component<{ children: ReactNode }> { state = { failed: false }; static getDerivedStateFromError() { return { failed: true } } render() { return this.state.failed ? 'Could not open' : this.props.children } }
/** Opens a page whose file is missing, as each load of the tab would. */
async function openMissing() {
  const before = reload.mock.calls.length
  const Page = lazyPage(() => Promise.reject(new Error('Loading chunk 7 failed')))
  const view = render(<Boundary><Suspense fallback="Loading"><Page /></Suspense></Boundary>)
  await vi.waitFor(() => expect(reload.mock.calls.length > before || view.container.textContent === 'Could not open').toBe(true))
  view.unmount()
  return reload.mock.calls.length > before
}
vi.stubGlobal('location', { ...window.location, reload })

it('loads a page once, however often it is preloaded', async () => {
  const load = vi.fn().mockResolvedValue(() => <p>Page</p>)
  const Page = lazyPage(load)
  await Page.preload(); await Page.preload()
  render(<Suspense><Page /></Suspense>)
  expect(await screen.findByText('Page')).toBeInTheDocument()
  expect(load).toHaveBeenCalledOnce()
})
it('reloads once when a release has removed the file, after a failed preload', async () => {
  const load = vi.fn().mockRejectedValue(new Error('Loading chunk 7 failed'))
  const Page = lazyPage(load)
  await expect(Page.preload()).rejects.toThrow()
  render(<Suspense fallback="Loading"><Page /></Suspense>)
  await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  expect(load).toHaveBeenCalledTimes(2)
})
it('loads again when it is tried again, but not by itself', async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  const load = vi.fn().mockRejectedValue(new Error('Loading chunk 7 failed')), Page = lazyPage(load)
  class Retry extends Component<object> { state = { failed: false }; static getDerivedStateFromError() { return { failed: true } } render() { return this.state.failed ? <button onClick={() => { retryPages(); this.setState({ failed: false }) }}>Try again</button> : <Suspense fallback="Loading"><Page /></Suspense> } }
  render(<Retry />)
  fireEvent.click(await screen.findByRole('button')); expect(await screen.findByRole('button')).toBeInTheDocument()
  expect(load).toHaveBeenCalledTimes(2)
  load.mockResolvedValue(() => <p>Page</p>); fireEvent.click(screen.getByRole('button'))
  expect(await screen.findByText('Page')).toBeInTheDocument(); expect(load).toHaveBeenCalledTimes(3)
})
it('never reloads twice for the same build, however long the tab stays open', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    setBuild('one')
    expect(await openMissing()).toBe(true)
    for (let day = 0; day < 3; day++) { vi.advanceTimersByTime(86_400_000); expect(await openMissing()).toBe(false) }
    setBuild('two'); expect(await openMissing()).toBe(true)
    // Two releases answering in turn during a deployment cannot bounce the tab between them.
    setBuild('one'); expect(await openMissing()).toBe(false)
    setBuild('two'); expect(await openMissing()).toBe(false)
  } finally { vi.useRealTimers() }
})
it('does not reload when it could not remember doing so, or while offline', async () => {
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
  expect(await openMissing()).toBe(false)
  write.mockImplementation(() => {}); expect(await openMissing()).toBe(false); write.mockRestore()
  const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
  expect(await openMissing()).toBe(false); read.mockRestore()
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  expect(await openMissing()).toBe(false)
})
