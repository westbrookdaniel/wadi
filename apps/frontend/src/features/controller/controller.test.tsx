import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { fakeController, hints } from '@/test/controller'

import { Controller } from '.'
import { buttons } from './buttons'
import { nearest, type Box } from './geometry'
import { familyOf } from './pads'

vi.setConfig({ testTimeout: 10_000 })
let pad: ReturnType<typeof fakeController>
beforeEach(() => { window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList; pad = fakeController() })
afterEach(() => { cleanup(); pad.restore(); vi.restoreAllMocks(); document.documentElement.removeAttribute('data-controller') })

const inUse = () => document.documentElement.hasAttribute('data-controller')
const show = async (page: React.ReactNode, awake = true) => {
  render(<>{page}<Controller /></>)
  await waitFor(() => expect(document.querySelector('[data-controller-ui]')).toBeInTheDocument())
  await pad.read()
  if (awake) { await pad.press('down'); expect(inUse()).toBe(true) }
}
const three = <main><button>One</button><button>Two</button><button>Three</button></main>

const box = (left: number, top: number, width = 100, height = 100): Box => ({ left, top, right: left + width, bottom: top + height })
it('goes to what lies straight ahead before what is closer to one side', () => {
  const among = [['beside', box(130, 110)], ['ahead', box(0, 160)], ['behind', box(0, -120)]] as const
  expect(nearest(box(0, 0), 'down', among)).toBe('ahead')
  expect(nearest(box(0, 0), 'up', among)).toBe('behind')
  expect(nearest(box(0, 0), 'left', among)).toBeUndefined()
  // Along a row, a little lower is still the same row.
  expect(nearest(box(0, 0), 'right', [['lower', box(120, 20)], ['next row', box(110, 130)]] as const, true)).toBe('lower')
})
it('knows whose names are on the buttons', () => {
  expect(['Xbox 360 Controller', 'DualSense Wireless Controller (Vendor: 054c Product: 0ce6)', 'Wireless Controller', 'Pro Controller (Vendor: 057e Product: 2009)', 'Something (STANDARD GAMEPAD)'].map(familyOf)).toEqual(['xbox', 'playstation', 'playstation', 'nintendo', 'xbox'])
})

it('leaves the page alone until a button is pressed or a stick is pushed, however far the stick drifts', async () => {
  pad.pads[0].axes = [.32, -.25, .1, .28]
  await show(three, false); await pad.read(10)
  expect(inUse()).toBe(false); expect(document.body).toHaveFocus(); expect(hints()).toEqual([])
  pad.pads[0].axes = [.32, .9, 0, 0]; await pad.read(8)
  expect(inUse()).toBe(true); expect(screen.getByRole('button', { name: 'One' })).toHaveFocus(); expect(hints()).toEqual(['A Select'])
})
it('is put away by the mouse, a touch or a key, and comes back where it was', async () => {
  await show(three); await pad.press('down')
  const two = screen.getByRole('button', { name: 'Two' }); expect(two).toHaveFocus()
  for (const away of [() => { fireEvent.pointerMove(window, { screenX: 5, screenY: 5 }); fireEvent.pointerMove(window, { screenX: 40, screenY: 5 }) }, () => fireEvent.pointerDown(document.body), () => fireEvent.keyDown(document.body, { key: 'Shift' })]) {
    await pad.wait(350); away(); expect(inUse()).toBe(false); await pad.read(); expect(hints()).toEqual([])
    await pad.press('down'); expect(inUse()).toBe(true); expect(two).toHaveFocus()
  }
})
it('ignores a mouse that lies still while the page moves under it', async () => {
  await show(three)
  for (const x of [5, 5, 6]) fireEvent.pointerMove(window, { screenX: x, screenY: 5 })
  expect(inUse()).toBe(true)
})
it('moves again and again while a direction is held, and does nothing with what was already held', async () => {
  pad.pads[0].buttons[13].pressed = true
  await show(three, false); await pad.read(8); expect(inUse()).toBe(false)
  await pad.hold('down', false); await pad.press('down')
  await pad.hold('down'); expect(screen.getByRole('button', { name: 'Two' })).toHaveFocus()
  await pad.wait(560); expect(screen.getByRole('button', { name: 'Three' })).toHaveFocus()
})
it('reads nothing once the last controller is gone, or the window is not in front', async () => {
  await show(three); pad.pads[0].connected = false; await pad.wait(60)
  expect(inUse()).toBe(false)
  const quiet = async () => { const before = pad.reads(); await pad.wait(80); expect(pad.reads()).toBe(before) }
  await quiet()
  // It is announced by its first press, which then already counts.
  pad.pads[0].buttons[0].pressed = true; await pad.connect(); expect(inUse()).toBe(true); await pad.hold('a', false)
  vi.mocked(document.hasFocus).mockReturnValue(false); fireEvent.blur(window); await quiet()
  vi.mocked(document.hasFocus).mockReturnValue(true); fireEvent.focus(window); await pad.read()
})
it('takes any of several controllers, says its names, and leaves unknown ones alone', async () => {
  pad.add('Odd wheel', { mapping: '', axes: [1, 1] })
  const second = pad.add('Pro Controller (Vendor: 057e Product: 2009)')
  await show(<main><button>One</button><button>Two</button></main>); expect(hints()).toEqual(['A Select'])
  await pad.hold('down', true, second); await pad.hold('down', false, second)
  expect(screen.getByRole('button', { name: 'Two' })).toHaveFocus(); await waitFor(() => expect(hints()).toEqual(['B Select']))
})
it.each([['may not be asked', () => { throw new DOMException('Not here', 'SecurityError') }], ['are unknown to the browser', undefined]])('does nothing where controllers %s', async (_, value) => {
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value })
  render(<>{three}<Controller /></>); await pad.wait(50)
  expect(document.querySelector('[data-controller-ui]')).toBeNull()
})

it('presses what has the focus with A, and closes what is open with B', async () => {
  await show(<main><Dialog><DialogTrigger>Open it</DialogTrigger><DialogContent><DialogTitle>Sure?</DialogTitle><button>Yes</button></DialogContent></Dialog></main>)
  await waitFor(() => expect(hints()).toEqual(['A Open'])); await pad.press('a')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Yes' })).toHaveFocus()); await waitFor(() => expect(hints()).toEqual(['A Select', 'B Close']))
  await pad.press('b')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); await waitFor(() => expect(screen.getByRole('button', { name: 'Open it' })).toHaveFocus())
})
it('goes to what is nearest when what had the focus goes', async () => {
  function List() { const [items, setItems] = useState(['One', 'Two', 'Three']); return <ul>{items.map((item, index) => <li key={item}><button data-at={`0 ${index * 50} 200 40`} onClick={() => setItems(items.filter(other => other !== item))}>{item}</button></li>)}</ul> }
  await show(<main><List /></main>); await pad.press('down', 'a')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Three' })).toHaveFocus())
})
it('comes back to the item it left in a row, and jumps between sections', async () => {
  const row = (name: string, top: number) => <section aria-label={name}>{[0, 1, 2].map(at => <button key={at} data-at={`${at * 110} ${top} 100 40`}>{name} {at}</button>)}</section>
  await show(<main>{row('Upper', 0)}{row('Lower', 100)}</main>)
  await pad.press('right', 'rb'); expect(screen.getByRole('button', { name: 'Lower 0' })).toHaveFocus()
  await pad.press('lb'); expect(screen.getByRole('button', { name: 'Upper 1' })).toHaveFocus()
})
it('gives a button the job a page has for it, and starts where the page says', async () => {
  const run = vi.fn()
  await show(<main><button>One</button><div ref={buttons(() => ({ y: { label: 'Shuffle', run } }))}><button data-lands="">Two</button></div></main>)
  expect(screen.getByRole('button', { name: 'Two' })).toHaveFocus(); await waitFor(() => expect(hints()).toEqual(['A Select', 'Y Shuffle', 'LB/RB Section'].slice(0, 2)))
  await pad.press('y'); expect(run).toHaveBeenCalledOnce()
  await pad.press('up', 'y'); expect(run).toHaveBeenCalledOnce()
})

it('types with its own keyboard, and hides what the field hides', async () => {
  const submit = vi.fn(event => event.preventDefault()), key = (name: string) => [...document.querySelectorAll<HTMLElement>('.pad-panel button')].find(element => element.textContent === name)!
  await show(<form onSubmit={submit}><input aria-label="Password" type="password" /><button>Sign in</button></form>)
  const field = screen.getByLabelText('Password'); expect(field).toHaveFocus(); expect(hints()).toEqual(['A Type'])
  // Only A opens it, and a phone keeps its own keyboard for whoever touches the field.
  expect(document.querySelector('.pad-panel')).toBeNull(); expect(field).toHaveAttribute('inputmode', 'none')
  await pad.press('a'); fireEvent.click(key('q')); fireEvent.click(key('w')); await pad.press('y')
  expect(field).toHaveValue('qw '); await waitFor(() => expect(document.querySelector('.pad-panel p')).toHaveTextContent('•••')); expect(document.querySelector('.pad-panel p')).not.toHaveTextContent('q')
  await pad.press('x'); expect(field).toHaveValue('qw'); expect(field).toHaveFocus()
  await pad.press('b'); expect(document.querySelector('.pad-panel')).toBeNull(); expect(field).toHaveValue('qw')
  await pad.press('down'); expect(field).not.toHaveAttribute('inputmode')
})
it('has only numbers for a field that takes only those', async () => {
  await show(<input aria-label="Channel number" inputMode="numeric" />); await pad.press('a')
  expect([...document.querySelectorAll('.pad-panel button')].map(key => key.textContent).join('')).toBe('1234567890Done')
})
it('opens a choice of its own for a select', async () => {
  const change = vi.fn()
  await show(<select aria-label="Sort" defaultValue="b" onChange={event => change(event.target.value)}><option value="a">Newest</option><option value="b">Oldest</option></select>)
  await pad.press('a'); const options = [...document.querySelectorAll('.pad-panel button')]; expect(options.map(option => option.textContent)).toEqual(['Newest', 'Oldest'])
  await pad.press('up', 'a'); await waitFor(() => expect(change).toHaveBeenCalledWith('a')); expect(document.querySelector('.pad-panel')).toBeNull()
})

it('is not woken by what nobody pressed: a trigger that never rests, or another window', async () => {
  pad.pads[0].connected = false; pad.pads[0].buttons[6].pressed = true
  render(<>{three}<Controller /></>); await pad.connect()
  await waitFor(() => expect(document.querySelector('[data-controller-ui]')).toBeInTheDocument()); await pad.wait(60)
  expect(inUse()).toBe(false)
  // Announced again by a press that was meant for the window in front.
  vi.mocked(document.hasFocus).mockReturnValue(false); fireEvent.blur(window); pad.pads[0].buttons[0].pressed = true
  await pad.connect(); await pad.wait(40); expect(inUse()).toBe(false)
})
it('stays in use when the controller also sends keys and moves the mouse, and presses only once', async () => {
  const run = vi.fn(), key = () => fireEvent.keyDown(document.activeElement!, { key: 'Enter' })
  await show(<main><button onClick={run}>One</button></main>)
  await pad.hold('a'); expect(key()).toBe(false)
  fireEvent.pointerMove(window, { screenX: 5, screenY: 5 }); fireEvent.pointerMove(window, { screenX: 90, screenY: 5 })
  expect(inUse()).toBe(true); await pad.hold('a', false); expect(run).toHaveBeenCalledOnce()
  // The key may come first.
  await pad.wait(600); pad.pads[0].buttons[0].pressed = true; expect(key()).toBe(false); await pad.read(); expect(inUse()).toBe(true); expect(run).toHaveBeenCalledTimes(2)
  await pad.hold('a', false); await pad.wait(600); expect(key()).toBe(true); expect(inUse()).toBe(false)
})
it('goes on while something inside the page, such as a trailer, has the window\'s focus', async () => {
  await show(three); fireEvent.blur(window); await pad.press('down'); expect(screen.getByRole('button', { name: 'Two' })).toHaveFocus()
})
it('has numbers for a field the page itself gave the focus', async () => {
  await show(<main><button>One</button><input aria-label="Code" inputMode="numeric" autoFocus /></main>, false)
  await pad.press('down', 'a'); expect(document.querySelector('[data-numbers]')).toBeInTheDocument(); expect(screen.getByLabelText('Code')).toHaveAttribute('inputmode', 'none')
})
it('does not press a second time what is already closing', async () => {
  const run = vi.fn()
  await show(<main><button data-at="0 0 100 40">Behind</button><div role="dialog" data-state="closed"><button data-at="0 100 100 40" onClick={run} autoFocus>Delete</button></div></main>)
  await pad.press('a'); expect(run).not.toHaveBeenCalled(); expect(screen.getByRole('button', { name: 'Behind' })).toHaveFocus()
})
it('does not press what only just appeared under the thumb', async () => {
  const run = vi.fn(), pause = vi.fn()
  function Film() { const [offer, setOffer] = useState(false); return <div data-rest="" ref={buttons(focused => focused ? {} : { a: { run: pause } })}><button tabIndex={-1} data-testid="offer" onClick={() => setOffer(true)} />{offer ? <button data-lands="" onClick={run}>Play now</button> : null}</div> }
  await show(<Film />, false); await pad.press('a'); expect(pause).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByTestId('offer')); await waitFor(() => expect(screen.getByRole('button', { name: 'Play now' })).toHaveFocus())
  await pad.press('a'); expect(run).not.toHaveBeenCalled()
  await pad.wait(600); await pad.press('a'); expect(run).toHaveBeenCalledOnce()
})
it('types where the caret is, over what is selected, and no more than fits', async () => {
  function Code() { const [value, setValue] = useState('12'); return <input aria-label="Code" inputMode="numeric" maxLength={4} value={value} onChange={event => setValue(event.target.value.replace(/\D/g, ''))} /> }
  await show(<Code />); const field = screen.getByLabelText<HTMLInputElement>('Code'); await pad.press('a')
  const key = (name: string) => fireEvent.click([...document.querySelectorAll('.pad-panel button')].find(element => element.textContent === name)!)
  field.setSelectionRange(1, 1); key('9'); expect(field).toHaveValue('192'); expect(field.selectionStart).toBe(2)
  await pad.press('y'); expect(field).toHaveValue('192')
  field.setSelectionRange(0, 2); key('5'); expect(field).toHaveValue('52'); field.setSelectionRange(2, 2); key('6'); key('7'); key('8'); expect(field).toHaveValue('5267')
})
