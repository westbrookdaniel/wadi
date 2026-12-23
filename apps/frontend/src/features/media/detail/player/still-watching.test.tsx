import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultAutoPlayback } from '@/store/auto-playback'
import { noteInput, shouldAsk } from './still-watching'
import { StillWatching } from './still-watching-screen'

const HOUR = 3_600_000
beforeEach(() => { vi.useFakeTimers(); noteInput() })
afterEach(() => { cleanup(); vi.useRealTimers() })

it('asks after three hours without input, and not a moment before', () => {
  vi.advanceTimersByTime(3 * HOUR - 1); expect(shouldAsk(defaultAutoPlayback)).toBe(false)
  vi.advanceTimersByTime(1); expect(shouldAsk(defaultAutoPlayback)).toBe(true)
})
it('goes by the clock, so a sleeping computer still counts', () => {
  vi.setSystemTime(Date.now() + 8 * HOUR)
  expect(shouldAsk(defaultAutoPlayback)).toBe(true)
})
it('can look ahead to when something would start', () => {
  vi.advanceTimersByTime(3 * HOUR - 10_000)
  expect(shouldAsk(defaultAutoPlayback, 9)).toBe(false); expect(shouldAsk(defaultAutoPlayback, 10)).toBe(true)
})
it('never asks while the setting is off', () => {
  vi.advanceTimersByTime(30 * HOUR); expect(shouldAsk({ ...defaultAutoPlayback, askStillWatching: false })).toBe(false)
})
/** A mouse reported at these places, one after the other, on the way across the screen. */
const move = (...places: number[]) => { for (const screenX of places) fireEvent.pointerMove(document.body, { screenX, screenY: 50 }) }
it.each(['pointerDown', 'keyDown', 'wheel'] as const)('starts the wait again on %s, even when something else handles it', event => {
  const stop = (caught: Event) => caught.stopImmediatePropagation()
  const names = ['pointerdown', 'keydown', 'wheel']
  for (const name of names) window.addEventListener(name, stop, true)
  vi.advanceTimersByTime(4 * HOUR); fireEvent[event](document.body)
  for (const name of names) window.removeEventListener(name, stop, true)
  expect(shouldAsk(defaultAutoPlayback)).toBe(false)
  vi.advanceTimersByTime(3 * HOUR); expect(shouldAsk(defaultAutoPlayback)).toBe(true)
})
it('starts the wait again when the mouse is moved, but not when it only rests there', () => {
  vi.advanceTimersByTime(4 * HOUR)
  move(500, 500, 501, 499, 500); expect(shouldAsk(defaultAutoPlayback)).toBe(true)
  // The pointer turns up somewhere else, as when a screen is unplugged.
  vi.advanceTimersByTime(1100); move(900, 900); expect(shouldAsk(defaultAutoPlayback)).toBe(true)
  move(905, 912); expect(shouldAsk(defaultAutoPlayback)).toBe(false)
})
it('does not take a key that is held down for someone being there', () => {
  vi.advanceTimersByTime(4 * HOUR)
  fireEvent.keyDown(document.body, { key: 'ArrowUp', repeat: true }); expect(shouldAsk(defaultAutoPlayback)).toBe(true)
  fireEvent.keyDown(document.body, { key: 'ArrowUp' }); expect(shouldAsk(defaultAutoPlayback)).toBe(false)
})
it('does not take what the page does by itself for input', () => {
  render(<button>Play</button>)
  vi.advanceTimersByTime(4 * HOUR)
  act(() => { screen.getByRole('button').focus(); screen.getByRole('button').click(); window.dispatchEvent(new Event('scroll')) })
  expect(shouldAsk(defaultAutoPlayback)).toBe(true)
})
it('is announced with what is next, starts on Keep watching, and Escape goes back', () => {
  const keep = vi.fn(), back = vi.fn()
  render(<StillWatching next="Next: S1 E2, Two" back="Back to the show" onKeep={keep} onBack={back} />)
  expect(screen.getByRole('alertdialog', { name: 'Are you still watching?' })).toHaveAccessibleDescription('Next: S1 E2, Two')
  expect(screen.getByRole('button', { name: 'Keep watching' })).toHaveFocus()
  fireEvent.click(screen.getByRole('button', { name: 'Keep watching' })); expect(keep).toHaveBeenCalledOnce()
  fireEvent.keyDown(screen.getByRole('button', { name: 'Keep watching' }), { key: 'Escape' }); expect(back).toHaveBeenCalledOnce()
})
