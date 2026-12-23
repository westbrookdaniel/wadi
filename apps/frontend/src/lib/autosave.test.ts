import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useToastStore } from '@/components/ui/toast-context'
import { useAppStore } from '@/store/app-store'
import { flushAutosaves, TYPING_DELAY, useAutosave } from './autosave'

const toasts = () => useToastStore.getState().items
const run = async (label: string) => { await act(async () => { toasts().find(item => item.action?.label === label)!.action!.onClick() }) }
/** A server that answers each save only when told to. */
function server() {
  const waiting: { value: number; ok: () => Promise<void>; fail: () => Promise<void> }[] = []
  const save = vi.fn((value: number) => new Promise<number>((resolve, reject) => waiting.push({ value, ok: () => act(async () => resolve(value)), fail: () => act(async () => reject(new Error('offline'))) })))
  return { waiting, save }
}
let id = 0
const open = (save: (value: number) => Promise<number>, name = `document-${++id}`, saved = 1) => ({ name, ...renderHook(({ value }) => useAutosave(name, value, save), { initialProps: { value: saved } }) })
beforeEach(() => vi.useFakeTimers())
afterEach(async () => { await vi.advanceTimersByTimeAsync(5000); vi.useRealTimers(); useToastStore.setState({ items: [] }) })

it('shows a change at once, says it is saved only when it is, and undoes and redoes it', async () => {
  const { waiting, save } = server(), { result } = open(save)
  act(() => result.current.change('size', () => 2))
  expect(result.current.value).toBe(2)
  expect(toasts()).toEqual([])
  await waiting[0].ok()
  expect(toasts()).toMatchObject([{ title: 'Saved', action: { label: 'Undo' } }])
  await run('Undo')
  expect(result.current.value).toBe(1)
  await waiting[1].ok()
  expect(toasts().at(-1)).toMatchObject({ title: 'Undone', action: { label: 'Redo' } })
  await run('Redo')
  expect(waiting[2].value).toBe(2)
  await waiting[2].ok()
  expect(result.current.value).toBe(2)
})

it('puts the last saved value back when saving fails, and can try again', async () => {
  const { waiting, save } = server(), { result } = open(save)
  act(() => result.current.change('size', () => 2))
  await waiting[0].fail()
  expect(result.current.value).toBe(1)
  expect(toasts()).toMatchObject([{ tone: 'error', title: 'Couldn’t save that, so it’s back to how it was.' }])
  await run('Try again')
  expect(result.current.value).toBe(2)
  await waiting[1].ok()
  expect(result.current.value).toBe(2)
})

it('sends one save at a time and only the newest value, so an old answer cannot win', async () => {
  const { waiting, save } = server(), { result } = open(save)
  for (const value of [2, 3, 4]) act(() => result.current.change('size', () => value))
  expect(save.mock.calls).toEqual([[2]])
  await waiting[0].ok()
  expect(save.mock.calls).toEqual([[2], [4]])
  expect(result.current.value).toBe(4)
  await waiting[1].ok()
  expect(result.current.value).toBe(4)
  // Undo returns to where this control started.
  await run('Undo')
  expect(result.current.value).toBe(1)
  await waiting[2].ok()
})

it('ignores the failure of a save that a newer change replaces, and falls back to what the server has', async () => {
  const { waiting, save } = server(), { result } = open(save)
  act(() => result.current.change('a', () => 2)); act(() => result.current.change('b', () => 3))
  await waiting[0].fail()
  expect(toasts()).toEqual([])
  await waiting[1].ok()
  expect(result.current.value).toBe(3)
  act(() => result.current.change('a', () => 4)); act(() => result.current.change('b', () => 5))
  await waiting[2].ok()
  await waiting[3].fail()
  expect(result.current.value).toBe(4)
})

it('waits for a slider to rest, but not once the page is left', async () => {
  const { waiting, save } = server(), { result, unmount } = open(save)
  act(() => result.current.change('size', () => 2, TYPING_DELAY))
  await act(async () => { await vi.advanceTimersByTimeAsync(TYPING_DELAY - 1) })
  act(() => result.current.change('size', () => 3, TYPING_DELAY))
  await act(async () => { await vi.advanceTimersByTimeAsync(TYPING_DELAY - 1) })
  expect(save).not.toHaveBeenCalled()
  unmount()
  expect(save.mock.calls).toEqual([[3]])
  await waiting[0].ok()
})

it('continues an unfinished save on the next page that edits the same document', async () => {
  const { waiting, save } = server(), first = open(save)
  act(() => first.result.current.change('size', () => 2))
  first.unmount()
  const other = vi.fn(), second = open(other, first.name, 1)
  expect(second.result.current.value).toBe(2)
  act(() => second.result.current.change('size', value => value + 10))
  await waiting[0].ok()
  await waiting[1].ok()
  expect(save.mock.calls).toEqual([[2], [12]])
  expect(other).not.toHaveBeenCalled()
})

it('takes newer data from the server only while nothing is waiting', async () => {
  const { waiting, save } = server(), { result, rerender } = open(save)
  rerender({ value: 7 })
  expect(result.current.value).toBe(7)
  act(() => result.current.change('size', () => 8))
  rerender({ value: 9 })
  expect(result.current.value).toBe(8)
  await waiting[0].ok()
})

it('flushes everything on request, without waiting for ever', async () => {
  const { waiting, save } = server(), { result } = open(save)
  act(() => result.current.change('size', () => 2, TYPING_DELAY))
  let done = false
  void flushAutosaves().then(() => { done = true })
  expect(save).toHaveBeenCalledWith(2)
  await vi.advanceTimersByTimeAsync(100)
  expect(done).toBe(false)
  await waiting[0].ok(); await vi.advanceTimersByTimeAsync(0)
  expect(done).toBe(true)
  act(() => result.current.change('size', () => 3))
  void flushAutosaves().then(() => { done = false })
  await vi.advanceTimersByTimeAsync(4000)
  expect(done).toBe(false)
  await waiting[1].ok()
})

it('flushes when the app is hidden', async () => {
  const { waiting, save } = server(), { result } = open(save)
  act(() => result.current.change('size', () => 2, TYPING_DELAY))
  window.dispatchEvent(new Event('pagehide'))
  expect(save).toHaveBeenCalledWith(2)
  await waiting[0].ok()
})

it('sends a change that is queued behind a slow save when the page is closing', async () => {
  const { waiting, save } = server(), { result } = open(save)
  act(() => result.current.change('size', () => 2)); act(() => result.current.change('size', () => 3))
  window.dispatchEvent(new Event('pagehide')); window.dispatchEvent(new Event('pagehide'))
  expect(save.mock.calls).toEqual([[2], [3]])
  // The page came back after all.
  await waiting[1].ok(); await waiting[0].ok()
  await waiting[2]?.ok()
  expect(result.current.value).toBe(3)
})

it('drops an Undo that would also take back a newer change from elsewhere', async () => {
  const { waiting, save } = server(), { result, rerender } = open(save)
  act(() => result.current.change('size', () => 2))
  await waiting[0].ok()
  rerender({ value: 2 })
  expect(toasts()).toHaveLength(1)
  rerender({ value: 7 })
  expect(toasts()).toEqual([])
  expect(result.current.value).toBe(7)
})

it('offers no Undo or retry once another profile is open, but still reports a failure', async () => {
  const { waiting, save } = server(), { result } = open(save)
  useAppStore.setState({ activeProfileId: 'one' })
  act(() => result.current.change('size', () => 2))
  useAppStore.setState({ activeProfileId: 'two' })
  await waiting[0].ok()
  expect(toasts()).toEqual([])
  useAppStore.setState({ activeProfileId: 'one' })
  act(() => result.current.change('size', () => 3))
  useAppStore.setState({ activeProfileId: 'two' })
  await waiting[1].fail()
  expect(toasts()).toMatchObject([{ tone: 'error' }]); expect(toasts()[0].action).toBeUndefined()
  useAppStore.setState({ activeProfileId: null })
})

it('never sends a waiting change once another account is signed in', async () => {
  const { save } = server(), { result } = open(save)
  act(() => result.current.change('size', () => 2, TYPING_DELAY))
  act(() => useAppStore.setState(state => ({ authRevision: state.authRevision + 1 })))
  await act(async () => { await vi.advanceTimersByTimeAsync(TYPING_DELAY) })
  expect(save).not.toHaveBeenCalled()
  expect(result.current.value).toBe(1)
})
