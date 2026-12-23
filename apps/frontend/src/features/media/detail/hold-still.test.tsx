import { render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { HoldStill } from './hold-still'

afterEach(() => vi.restoreAllMocks())
/** jsdom has no layout, so rows are 50px each in a 100px box that scrolls. */
function layOut() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const box = document.querySelector<HTMLElement>('.box')!, rows = [...document.querySelectorAll('button')]
    const top = this === box ? 0 : rows.indexOf(this as HTMLButtonElement) * 50 - box.scrollTop
    return { top, bottom: top + (this === box ? 100 : 50) } as DOMRect
  })
}
const page = (names: string[]) => <div className="box" style={{ overflowY: 'auto' }}><HoldStill rows={names.join()}>{names.map(name => <button key={name} data-source>{name}</button>)}</HoldStill></div>
const top = (name: string) => [...document.querySelectorAll('button')].find(row => row.textContent === name)!.getBoundingClientRect().top

it('keeps the focused row in place when rows arrive above it', () => {
  layOut()
  const view = render(page(['b', 'd']))
  view.getByText('d').focus()
  view.rerender(page(['a', 'b', 'c', 'd']))
  expect(top('d')).toBe(50); expect(view.getByText('d')).toHaveFocus()
})
it('keeps the first row in view once someone has scrolled, and lets a list at its top grow', () => {
  layOut()
  const view = render(page(['b', 'c']))
  view.rerender(page(['a', 'b', 'c'])); expect(top('a')).toBe(0)
  document.querySelector('.box')!.scrollTop = 60
  view.rerender(page(['0', 'a', 'b', 'c'])); expect(top('b')).toBe(-10)
})
