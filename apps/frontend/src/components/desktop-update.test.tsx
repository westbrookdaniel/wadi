import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { DesktopUpdate } from '@/lib/desktop'
import { TooltipProvider } from '@/components/ui/tooltip'
import { DesktopUpdateControl } from './desktop-update'
afterEach(() => { delete window.wadiDesktop })
it('shows nothing until there is something to do', async () => {
  let notify: (state: DesktopUpdate) => void = () => {}
  const downloadUpdate = vi.fn(async () => {}), restartToUpdate = vi.fn(async () => {}), unsubscribe = vi.fn()
  window.wadiDesktop = {
    getStartFullscreen: async () => false, setStartFullscreen: async value => value, onStartFullscreenChanged: () => () => {}, appVersion: async () => '0.1.0', updateState: async () => ({ kind: 'idle' }), onUpdate: callback => { notify = callback; return unsubscribe }, downloadUpdate, restartToUpdate, checkUpdates: async () => ({ kind: 'idle' }),
    onOpenSettings: () => () => {}, openPage: async () => {}, session: async () => true, signIn: async () => true,
    request: async () => ({ status: 200, body: null }), media: async () => null, openExternal: async () => {},
  }
  const view = render(<TooltipProvider><DesktopUpdateControl /></TooltipProvider>)
  for (const state of [{ kind: 'idle' }, { kind: 'checking' }, { kind: 'downloading', version: '0.2.0', percent: 50 }, { kind: 'error', message: 'Try again.' }] satisfies DesktopUpdate[]) {
    act(() => notify(state)); expect(screen.queryByRole('button')).toBeNull()
  }
  act(() => notify({ kind: 'ready', version: '0.2.0' }))
  fireEvent.click(screen.getByRole('button', { name: 'Restart to update' }))
  await waitFor(() => expect(restartToUpdate).toHaveBeenCalledOnce())
  act(() => notify({ kind: 'available', version: '0.2.0' }))
  fireEvent.click(screen.getByRole('button', { name: 'Download update' }))
  await waitFor(() => expect(downloadUpdate).toHaveBeenCalledOnce())
  view.unmount(); expect(unsubscribe).toHaveBeenCalledOnce()
})
