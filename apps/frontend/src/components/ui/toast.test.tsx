import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { ToastProvider } from './toast'
import { toast, useToastStore } from './toast-context'

const undo = vi.fn()
const show = (...titles: string[]) => act(() => { for (const title of titles) toast({ title, action: { label: 'Undo', onClick: undo } }) })
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
const box = (title: string) => screen.getByText(title).parentElement!
const finger = { pointerId: 1, isPrimary: true, button: 0, pointerType: 'touch' }
/** jsdom gives events no usable time of their own, so each says when it happened. */
function swipe(target: Element, x: number, y: number, ms: number, last: 'pointerUp' | 'pointerCancel' = 'pointerUp') {
  const at = (name: 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel', clientX: number, clientY: number, time: number) => {
    const event = new PointerEvent(name.toLowerCase(), { ...finger, bubbles: true, cancelable: true, clientX, clientY })
    Object.defineProperty(event, 'timeStamp', { value: time })
    fireEvent(target, event)
  }
  at('pointerDown', 100, 100, 1000); at('pointerMove', 100 + x / 2, 100 + y / 2, 1000 + ms / 2); at('pointerMove', 100 + x, 100 + y, 1000 + ms); at(last, 100 + x, 100 + y, 1000 + ms)
}

beforeEach(() => { vi.useFakeTimers(); undo.mockClear(); render(<ToastProvider>{null}</ToastProvider>) })
afterEach(() => { vi.useRealTimers(); useToastStore.setState({ items: [] }) })

it('goes by itself after five seconds, and a tap does not hold it', () => {
  show('Saved')
  fireEvent.pointerEnter(box('Saved'), finger)
  wait(4900); expect(screen.getByText('Saved')).toBeInTheDocument()
  wait(200); expect(screen.queryByText('Saved')).toBeNull()
})

it('waits while a mouse rests on it', () => {
  show('Saved')
  fireEvent.pointerEnter(box('Saved'), { pointerType: 'mouse' })
  wait(20_000); expect(screen.getByText('Saved')).toBeInTheDocument()
  fireEvent.pointerLeave(box('Saved'), { pointerType: 'mouse' })
  wait(5100); expect(screen.queryByText('Saved')).toBeNull()
})

it('has a close button that does not undo', () => {
  show('Saved')
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
  expect(screen.queryByText('Saved')).toBeNull(); expect(undo).not.toHaveBeenCalled()
})

it.each([['left', -120, 0, 400], ['right', 120, 0, 400], ['down', 0, 120, 400], ['a quick flick', 30, 0, 40]])('can be swiped away: %s', (_, x, y, ms) => {
  show('First', 'Second')
  swipe(box('First'), x, y, ms); wait(200)
  expect(screen.queryByText('First')).toBeNull(); expect(screen.getByText('Second')).toBeInTheDocument()
})

it.each([['a short slow drag', 30, 0, 'pointerUp'], ['up', 0, -200, 'pointerUp'], ['an interrupted swipe', 200, 0, 'pointerCancel']] as const)('comes back after %s, then still goes by itself', (_, x, y, last) => {
  show('Saved')
  swipe(box('Saved'), x, y, 2000, last); wait(1000)
  expect(box('Saved').style.translate).toMatch(/^0(px)? 0(px)?$/)
  wait(4100); expect(screen.queryByText('Saved')).toBeNull()
})

it('does not press Undo when a swipe starts on it', () => {
  show('Saved')
  const button = screen.getByRole('button', { name: 'Undo' })
  swipe(button, 30, 0, 2000); fireEvent.click(button)
  expect(undo).not.toHaveBeenCalled()
  fireEvent.pointerDown(button, finger); fireEvent.pointerUp(button, finger); fireEvent.click(button)
  expect(undo).toHaveBeenCalledOnce()
})

it('keeps only the newest three', () => {
  show('One', 'Two', 'Three', 'Four')
  expect(screen.queryByText('One')).toBeNull(); expect(screen.getAllByRole('button', { name: 'Undo' })).toHaveLength(3)
})
