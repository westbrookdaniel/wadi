import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createPortal } from 'react-dom'
import { expect, it, vi } from 'vitest'

import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from './dialog'

const choose = vi.fn()
const open = async () => {
  render(<Dialog><DialogTrigger>Open</DialogTrigger><DialogContent sheet><DialogTitle>Menu</DialogTitle><DialogDescription>Pick</DialogDescription><button type="button" onClick={choose}>Settings</button></DialogContent></Dialog>)
  await userEvent.click(screen.getByRole('button', { name: 'Open' }))
  return screen.findByRole('dialog')
}
const drag = (target: Element, x: number, y: number) => {
  const finger = { pointerId: 1, isPrimary: true, button: 0, pointerType: 'touch' }
  ;([['pointerdown', 0, 0, 1000], ['pointermove', x / 2, y / 2, 2000], ['pointermove', x, y, 3000], ['pointerup', x, y, 3000]] as const).forEach(([type, clientX, clientY, time]) => {
    const event = new PointerEvent(type, { ...finger, bubbles: true, cancelable: true, clientX, clientY })
    Object.defineProperty(event, 'timeStamp', { value: time })
    fireEvent(target, event)
  })
}

it('closes when dragged down, without pressing what was under the finger', async () => {
  await open()
  const button = screen.getByRole('button', { name: 'Settings' })
  drag(button, 0, 160); fireEvent.click(button, { detail: 1 })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(choose).not.toHaveBeenCalled()
})

it.each([['a short drag', 0, 40], ['up', 0, -200], ['sideways', 200, 10]])('stays for %s', async (_, x, y) => {
  const dialog = await open()
  drag(dialog, x, y)
  await new Promise(done => setTimeout(done, 20))
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  expect(dialog.style.translate).toMatch(/^(0(px)?( 0(px)?)?)?$/)
})

it('starts on the first choice, not on the handle', async () => {
  await open()
  expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus()
})

it('has one handle, which closes it with a tap or a key', async () => {
  await open()
  await userEvent.click(screen.getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('lets a list that grows while it is open scroll', async () => {
  const dialog = await open()
  Object.defineProperties(dialog, { clientHeight: { value: 500 }, scrollHeight: { value: 500, configurable: true } })
  dialog.append(document.createElement('p'))
  await waitFor(() => expect(dialog.style.touchAction).toBe('none'))
  Object.defineProperty(dialog, 'scrollHeight', { value: 900 })
  dialog.append(document.createElement('p'))
  await waitFor(() => expect(dialog.style.touchAction).toBe(''))
})

it('stays when something opened from it, elsewhere on the page, is dragged', async () => {
  render(<Dialog open><DialogContent sheet><DialogTitle>Menu</DialogTitle><DialogDescription>Pick</DialogDescription>{createPortal(<p>Choices</p>, document.body)}</DialogContent></Dialog>)
  drag(await screen.findByText('Choices'), 0, 160)
  expect(screen.getByRole('dialog').style.translate).toBe('')
})

it('scrolls again once it is no longer on the bottom edge, as after turning the phone', async () => {
  const page = (sheet: boolean) => <Dialog open><DialogContent sheet={sheet}><DialogTitle>Menu</DialogTitle><DialogDescription>Pick</DialogDescription></DialogContent></Dialog>
  const view = render(page(true)), dialog = await screen.findByRole('dialog')
  dialog.append(document.createElement('p'))
  await waitFor(() => expect(dialog.style.touchAction).toBe('none'))
  view.rerender(page(false))
  expect(dialog.style.touchAction).toBe('')
})
