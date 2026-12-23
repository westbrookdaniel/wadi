import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NextEpisodePrompt } from './next-episode-prompt'
const episode = { id: 'next', title: 'The Crossing', season: 1, episode: 2 }
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })
it('continues once at the end of the countdown', () => {
  vi.useFakeTimers(); const next = vi.fn()
  render(<NextEpisodePrompt episode={episode} seconds={3} onContinue={next} onCancel={() => {}} />)
  act(() => vi.advanceTimersByTime(3000)); expect(next).toHaveBeenCalledTimes(1)
  act(() => vi.advanceTimersByTime(5000)); expect(next).toHaveBeenCalledTimes(1)
})
it('allows immediate playback and clears timers when cancelled/unmounted', () => {
  vi.useFakeTimers(); const next = vi.fn(); const cancel = vi.fn()
  const view = render(<NextEpisodePrompt episode={episode} seconds={10} onContinue={next} onCancel={cancel} />)
  fireEvent.click(screen.getByRole('button', { name: 'Stay here' })); expect(cancel).toHaveBeenCalledOnce()
  view.unmount(); act(() => vi.advanceTimersByTime(15000)); expect(next).not.toHaveBeenCalled()
  render(<NextEpisodePrompt episode={episode} seconds={10} onContinue={next} onCancel={cancel} />)
  fireEvent.click(screen.getByRole('button', { name: 'Play now' })); act(() => vi.advanceTimersByTime(15000)); expect(next).toHaveBeenCalledOnce()
})

it('holds an early countdown while paused or buffering, then resumes', () => {
  vi.useFakeTimers(); const next = vi.fn()
  const view = render(<NextEpisodePrompt episode={episode} seconds={3} paused onContinue={next} onCancel={() => {}} />)
  act(() => vi.advanceTimersByTime(10000)); expect(next).not.toHaveBeenCalled()
  expect(screen.getByRole('status')).toHaveTextContent('Countdown paused')
  view.rerender(<NextEpisodePrompt episode={episode} seconds={3} onContinue={next} onCancel={() => {}} />)
  act(() => vi.advanceTimersByTime(3000)); expect(next).toHaveBeenCalledOnce()
})

const screenIs = (...matching: string[]) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: matching.includes(query), addEventListener() {}, removeEventListener() {} }))
it('takes one row on a short screen, and can still be started or dismissed', () => {
  screenIs('(max-height: 500px)')
  const next = vi.fn(), cancel = vi.fn()
  render(<NextEpisodePrompt episode={episode} seconds={10} onContinue={next} onCancel={cancel} />)
  expect(screen.getByRole('heading', { name: 'The Crossing' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Stay here' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel autoplay' })); expect(cancel).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'Play now' })); expect(next).toHaveBeenCalledOnce()
})
it('moves out of the player and over the sources while they fill a phone, without starting again', () => {
  screenIs('(max-width: 800px) and (orientation: portrait)'); vi.useFakeTimers()
  const card = (sourcesOpen: boolean) => <div data-testid="player"><NextEpisodePrompt episode={episode} seconds={10} sourcesOpen={sourcesOpen} onContinue={() => {}} onCancel={() => {}} /></div>
  const view = render(card(false)), player = screen.getByTestId('player')
  expect(player).toContainElement(screen.getByRole('region', { name: 'Up next' }))
  act(() => vi.advanceTimersByTime(4000))
  view.rerender(card(true))
  expect(player).toBeEmptyDOMElement()
  expect(screen.getByRole('status')).toHaveTextContent('Playing in 6 seconds')
  view.rerender(card(false))
  expect(player).toContainElement(screen.getByRole('button', { name: 'Stay here' }))
})
