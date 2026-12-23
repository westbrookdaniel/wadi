import { expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fakeFullscreen } from '@/test/fullscreen'
import { Dialog, DialogContent, DialogTitle } from './dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select'

it('keeps settings and an open dropdown as they are when fullscreen starts or ends', async () => {
  fakeFullscreen()
  const settings = () => <Dialog open><DialogContent aria-describedby={undefined}>
    <DialogTitle>Subtitle settings</DialogTitle>
    <Select defaultValue="outline"><SelectTrigger aria-label="Text border"><SelectValue /></SelectTrigger><SelectContent>
      <SelectItem value="outline">Outline</SelectItem><SelectItem value="shadow">Shadow</SelectItem>
    </SelectContent></Select>
  </DialogContent></Dialog>
  const view = render(settings())
  await userEvent.click(screen.getByRole('combobox', { name: 'Text border' }))
  const dialog = document.querySelector('[role=dialog]'), list = screen.getByRole('listbox')
  for (const change of [() => document.documentElement.requestFullscreen(), () => document.exitFullscreen()]) {
    await change(); view.rerender(settings())
    expect(document.querySelector('[role=dialog]')).toBe(dialog); expect(screen.getByRole('listbox')).toBe(list)
  }
  await userEvent.click(screen.getByRole('option', { name: 'Shadow' }))
  expect(screen.getByRole('combobox', { name: 'Text border' })).toHaveTextContent('Shadow')
})
