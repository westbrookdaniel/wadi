import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAutoPlayback } from '@/store/auto-playback'
import type { PlayableStream, PlaybackTarget } from './types'
import { useSourcePick } from './use-source-pick'

beforeEach(() => { vi.useFakeTimers(); useAutoPlayback.getState().update({ enabled: true, preferredResolution: 1080 }) })
afterEach(() => { vi.useRealTimers(); useAutoPlayback.getState().reset() })
const source = (id: string, title: string, name?: string): PlayableStream => ({ addon_id: id, name, title, url: `https://example.invalid/${id}` })
const film = (id: string): PlaybackTarget => ({ mediaType: 'movie', mediaId: id, videoId: null })
function start(data: PlayableStream[], isSearching = true) {
  const client = new QueryClient()
  const view = renderHook(({ data, isSearching, target }) => useSourcePick({ data, isSearching }, target), {
    initialProps: { data, isSearching, target: film('one') }, wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  })
  return { ...view, picked: () => view.result.current.pick?.stream.addon_id, answer: (data: PlayableStream[], isSearching = true, target = film('one')) => view.rerender({ data, isSearching, target }) }
}
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))
const ready = source('ready', '1080p', '[RD+]'), plain = source('plain', '1080p'), poor = source('poor', '480p', '[RD+]')

it('settles at once on a ready source with everything asked for', () => {
  expect(start([ready]).picked()).toBe('ready')
})
it('settles on the best there is as soon as every addon has answered', () => {
  const view = start([poor])
  wait(2000); expect(view.picked()).toBeUndefined()
  view.answer([poor], false); expect(view.picked()).toBe('poor')
})
it('gives slower addons a moment, counted from the first usable source', () => {
  const view = start([])
  wait(9000); view.answer([plain])
  wait(3900); expect(view.picked()).toBeUndefined(); expect(view.result.current.deciding).toBe(true)
  wait(200); expect(view.picked()).toBe('plain')
})
it('takes something better that arrives in that moment', () => {
  const view = start([plain])
  wait(1000); view.answer([plain, ready]); expect(view.picked()).toBe('ready')
})
it('does not settle for a much worse source while an addon may still answer', () => {
  const view = start([poor])
  wait(5000); expect(view.picked()).toBeUndefined()
  view.answer([poor, plain]); expect(view.picked()).toBe('plain')
  const alone = start([poor]); wait(12_000); expect(alone.picked()).toBe('poor')
})
it('stays with its choice when a late answer ranks higher, and starts over for another video', () => {
  const view = start([plain]); wait(4000); expect(view.picked()).toBe('plain')
  view.answer([ready, { ...plain }]); expect(view.picked()).toBe('plain')
  // Unless that is gone.
  view.answer([ready]); expect(view.picked()).toBe('ready')
  view.answer([plain], true, film('two')); expect(view.picked()).toBeUndefined()
  wait(4000); expect(view.picked()).toBe('plain')
})
