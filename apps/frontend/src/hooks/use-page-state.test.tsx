import { act, renderHook, cleanup } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { usePageState } from './use-page-state'
import { useAppStore } from '@/store/app-store'
afterEach(() => { cleanup(); useAppStore.setState({ activeProfileId: null }) })
it('restores browsing state after unmount without leaking it to another profile', () => {
  useAppStore.setState({ activeProfileId: 'page-state-a' })
  const first = renderHook(() => usePageState('query-test', ''))
  act(() => first.result.current[1]('coast'))
  first.unmount()
  const second = renderHook(() => usePageState('query-test', ''))
  expect(second.result.current[0]).toBe('coast')
  act(() => useAppStore.setState({ activeProfileId: 'page-state-b' }))
  expect(second.result.current[0]).toBe('')
  act(() => useAppStore.setState({ activeProfileId: 'page-state-a' }))
  expect(second.result.current[0]).toBe('coast')
})

it('composes batched functional state updates', () => {
  const state = renderHook(() => usePageState('batch', 0))
  act(() => { state.result.current[1](value => value + 1); state.result.current[1](value => value + 1) })
  expect(state.result.current[0]).toBe(2)
})
