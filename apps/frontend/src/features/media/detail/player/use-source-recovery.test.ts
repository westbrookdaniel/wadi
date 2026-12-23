import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { initialPlayerState } from './state'
import { useSourceRecovery } from './use-source-recovery'

const sources = ['a', 'b', 'c', 'd'].map(name => ({ url: `https://example.test/${name}` }))
const base = (): Parameters<typeof useSourceRecovery>[0] => ({
  episodeKey: 'episode', source: sources[0],
  state: { ...initialPlayerState, status: 'ready', duration: 1000, currentTime: 42, playing: true, sourceUrl: sources[0].url },
  candidates: sources, enabled: true, attempts: 2, timeoutSeconds: 10, savedPosition: 0,
  onSwitch: vi.fn(), onFailure: vi.fn(),
})
afterEach(() => vi.useRealTimers())

it('preserves a rewind to zero and pause state, ignores stale errors, and bounds retries', () => {
  const input = base()
  const hook = renderHook(props => useSourceRecovery(props), { initialProps: input })
  const paused = { ...input.state, currentTime: 0, playing: false }
  hook.rerender({ ...input, state: paused })
  hook.rerender({ ...input, state: { ...paused, status: 'error', currentTime: 0 } })
  expect(input.onSwitch).toHaveBeenLastCalledWith(sources[1], 0, false)
  // The old decoder's error must not consume another attempt after switching.
  hook.rerender({ ...input, source: sources[1], state: { ...paused, status: 'error' } })
  expect(input.onSwitch).toHaveBeenCalledTimes(1)
  hook.rerender({ ...input, source: sources[1], state: { ...paused, status: 'loading', sourceUrl: sources[1].url } })
  hook.rerender({ ...input, source: sources[1], state: { ...paused, status: 'error', sourceUrl: sources[1].url } })
  expect(input.onSwitch).toHaveBeenLastCalledWith(sources[2], 0, false)
  hook.rerender({ ...input, source: sources[2], state: { ...paused, status: 'loading', sourceUrl: sources[2].url } })
  hook.rerender({ ...input, source: sources[2], state: { ...paused, status: 'error', sourceUrl: sources[2].url } })
  expect(input.onSwitch).toHaveBeenCalledTimes(2)
  expect(hook.result.current.exhausted).toBe(true)
})

it('times out startup once, cancels timers on unmount, and leaves established seeks alone', () => {
  vi.useFakeTimers()
  const input = base()
  const hook = renderHook(props => useSourceRecovery(props), { initialProps: { ...input, state: { ...input.state, status: 'loading' as const, duration: 0 } } })
  act(() => vi.advanceTimersByTime(10000))
  expect(input.onSwitch).toHaveBeenCalledTimes(1)
  act(() => vi.advanceTimersByTime(10000))
  expect(input.onSwitch).toHaveBeenCalledTimes(1)
  hook.unmount()
  act(() => vi.advanceTimersByTime(10000))
  expect(input.onSwitch).toHaveBeenCalledTimes(1)
  const seek = renderHook(() => useSourceRecovery({ ...input, state: { ...input.state, status: 'loading', duration: 1000 } }))
  act(() => vi.advanceTimersByTime(20000))
  expect(input.onSwitch).toHaveBeenCalledTimes(1)
  seek.unmount()
})

it('never retries the same URL, supports manual recovery when disabled, and resets for the next episode', () => {
  const input = base()
  const hook = renderHook(props => useSourceRecovery(props), { initialProps: { ...input, enabled: false } })
  act(() => { hook.result.current.tryAnother() })
  expect(input.onSwitch).toHaveBeenLastCalledWith(sources[1], 42, true)
  hook.rerender({ ...input, enabled: false, source: sources[1], state: { ...input.state, sourceUrl: sources[1].url, status: 'loading' } })
  act(() => { hook.result.current.tryAnother() })
  expect(input.onSwitch).toHaveBeenLastCalledWith(sources[2], 42, true)
  hook.rerender({ ...input, enabled: false, episodeKey: 'next', state: { ...input.state, currentTime: 0 } })
  act(() => { hook.result.current.tryAnother() })
  expect(input.onSwitch).toHaveBeenLastCalledWith(sources[1], 0, true)
})

it('retains each provider reason during retries and at the retry limit', () => {
  const input = base()
  const hook = renderHook(props => useSourceRecovery(props), { initialProps: input })
  hook.rerender({ ...input, state: { ...input.state, status: 'error', error: 'HTTP 404: video link not found' } })
  expect(hook.result.current.failures[0].reason).toContain('HTTP 404')
  hook.rerender({ ...input, source: sources[1], state: { ...input.state, sourceUrl: sources[1].url, status: 'loading', duration: 0 } })
  hook.rerender({ ...input, source: sources[1], state: { ...input.state, sourceUrl: sources[1].url, status: 'error', error: 'Not cached yet' } })
  expect(hook.result.current.failures.map(item => item.reason)).toEqual(['HTTP 404: video link not found', 'Not cached yet'])
})

it('names the switch in progress without keeping provider links, until a frame arrives', () => {
  const input = base()
  const hook = renderHook(props => useSourceRecovery(props), { initialProps: input })
  hook.rerender({ ...input, state: { ...input.state, status: 'error', error: 'Error fetching https://example.test/a?token=secret: 404 Not Found' } })
  expect(hook.result.current.switching).toMatchObject({ from: sources[0], to: sources[1], reason: 'Error fetching the video link: 404 Not Found' })
  hook.rerender({ ...input, source: sources[1], state: { ...input.state, sourceUrl: sources[1].url, status: 'loading', duration: 0 } })
  expect(hook.result.current.switching).not.toBeNull()
  hook.rerender({ ...input, source: sources[1], state: { ...input.state, sourceUrl: sources[1].url, hasFrame: true } })
  expect(hook.result.current.switching).toBeNull()
})

it('removes a provider link that contains spaces', () => {
  const spaced = { url: 'https://example.test/My Film.mkv?token=secret' }
  const input = { ...base(), source: spaced }
  const hook = renderHook(props => useSourceRecovery(props), { initialProps: { ...input, state: { ...input.state, sourceUrl: spaced.url } } })
  hook.rerender({ ...input, state: { ...input.state, sourceUrl: spaced.url, status: 'error', error: `Error fetching ${spaced.url}: 404 Not Found` } })
  expect(hook.result.current.failures[0].reason).toBe('Error fetching the video link: 404 Not Found')
})

it('stops announcing another source when the same one is retried', () => {
  const input = { ...base(), enabled: false }
  const hook = renderHook(props => useSourceRecovery(props), { initialProps: input })
  hook.rerender({ ...input, state: { ...input.state, status: 'error', error: 'HTTP 503' } })
  expect(hook.result.current.switching).not.toBeNull()
  hook.rerender({ ...input, state: { ...input.state, status: 'loading' } })
  expect(hook.result.current.switching).toBeNull()
})

it('starts clean when a source that recovery once chose is picked by hand', () => {
  const input = { ...base(), attempts: 1 }
  const hook = renderHook(props => useSourceRecovery(props), { initialProps: input })
  const at = (index: number, status: 'loading' | 'error') => hook.rerender({ ...input, source: sources[index], state: { ...input.state, sourceUrl: sources[index].url, status, duration: 0 } })
  at(0, 'error')
  expect(input.onSwitch).toHaveBeenLastCalledWith(sources[1], 42, true)
  for (const index of [1, 2]) { at(index, 'loading'); at(index, 'error') }
  expect(hook.result.current.exhausted).toBe(true)
  at(1, 'loading')
  expect(hook.result.current).toMatchObject({ exhausted: false, notice: null, switching: null })
})

it('starts over from the first source with every attempt available again', () => {
  const input = { ...base(), attempts: 1 }
  const hook = renderHook(props => useSourceRecovery(props), { initialProps: input })
  const at = (index: number, status: 'loading' | 'error') => hook.rerender({ ...input, source: sources[index], state: { ...input.state, sourceUrl: sources[index].url, status, duration: 0 } })
  at(0, 'error'); at(1, 'loading'); at(1, 'error')
  expect(hook.result.current.exhausted).toBe(true)
  act(() => { expect(hook.result.current.startOver()).toBe(true) })
  expect(input.onSwitch).toHaveBeenLastCalledWith(sources[0], 42, true)
  expect(hook.result.current).toMatchObject({ exhausted: false, failures: [] })
  at(0, 'loading'); at(0, 'error')
  expect(input.onSwitch).toHaveBeenLastCalledWith(sources[1], 42, true)
})

it('does not go through every source for a problem on this computer', () => {
  const input = base()
  const hook = renderHook(props => useSourceRecovery(props), { initialProps: input })
  hook.rerender({ ...input, state: { ...input.state, status: 'error', error: 'This computer is offline.' } })
  expect(input.onSwitch).not.toHaveBeenCalled()
  expect(input.onFailure).not.toHaveBeenCalled()
  // Nor is it held against the source once the computer is back.
  expect(hook.result.current).toMatchObject({ exhausted: false, failures: [] })
})

it('lists each source once, with what went wrong last', () => {
  const input = { ...base(), enabled: false }
  const hook = renderHook(props => useSourceRecovery(props), { initialProps: input })
  for (const error of ['HTTP 503', 'The video stopped before the end.']) {
    hook.rerender({ ...input, state: { ...input.state, status: 'loading' } })
    hook.rerender({ ...input, state: { ...input.state, status: 'error', error } })
  }
  expect(hook.result.current.failures.map(item => item.reason)).toEqual(['The video stopped before the end.'])
})
