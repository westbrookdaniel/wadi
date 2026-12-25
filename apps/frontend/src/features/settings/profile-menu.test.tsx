import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import type { DesktopUpdate } from '@/lib/desktop'
import { router } from '@/router'
import { useAppStore } from '@/store/app-store'
import { createSettingsApp, installDesktop, onPhone, resetSettingsApp } from '@/test/settings-app'

const request = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', async original => ({ ...await original<typeof import('@/api/client')>(), apiRequest: request }))
// The dialog loads on demand, which can outlast a wait on a busy computer.
beforeAll(() => import('../invites/invite-dialog'))
afterEach(resetSettingsApp)
const openMenu = async () => { await userEvent.click(await screen.findByRole('button', { name: 'Profile and settings' })) }

it('lists profiles with the current one ticked, and leads to Settings and Addons', async () => {
  const app = createSettingsApp(request)
  await app.open('/settings/account')
  await openMenu()
  expect(await screen.findByRole('menuitemcheckbox', { name: 'Robin' })).toBeChecked()
  expect(screen.getByRole('menuitemcheckbox', { name: 'Ash' })).not.toBeChecked()
  expect(screen.queryByRole('menuitem', { name: /Update to/ })).toBeNull()
  await userEvent.click(screen.getByRole('menuitem', { name: 'Addons' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/settings/addons'))
  await openMenu(); await userEvent.keyboard('{End}{ArrowUp}{ArrowUp}{ArrowUp}{Enter}')
  await waitFor(() => expect(router.state.location.pathname).toBe('/settings/home'))
})

it('finishes saving to the old profile before switching, and shows the new profile’s own values', async () => {
  const app = createSettingsApp(request), hold = Promise.withResolvers<void>()
  app.api.state.styles = { 'qa-second': { subtitle_size: 2, subtitle_text_color: '#ffffff', subtitle_outline_style: 'outline', subtitle_outline_width: 1.5, subtitle_outline_color: '#000000', subtitle_background_color: '#000000', subtitle_background_opacity: 0, subtitle_font_family: 'sans-serif' } }
  app.before(call => call.method === 'PUT' ? hold.promise : undefined)
  await app.open('/settings/subtitles/exact')
  // Still inside the typing delay when the profile is switched.
  fireEvent.change(await screen.findByRole('slider', { name: 'Font scale' }), { target: { value: '1.5' } })
  await openMenu(); await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Ash' }))
  await waitFor(() => expect(app.writes('/api/profiles/qa-profile/subtitle-style')).toHaveLength(1))
  expect(app.writes('/api/profiles/select')).toHaveLength(0)
  hold.resolve()
  await waitFor(() => expect(useAppStore.getState().activeProfileId).toBe('qa-second'))
  await waitFor(async () => expect(await screen.findByRole('slider', { name: 'Font scale' })).toHaveValue('2'))
  expect(app.api.state.styles).toMatchObject({ 'qa-profile': { subtitle_size: 1.5 }, 'qa-second': { subtitle_size: 2 } })
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
})

it('stays on the profile and says so when switching fails', async () => {
  const app = createSettingsApp(request)
  app.before(call => { if (call.path === '/api/profiles/select') throw new Error('offline') })
  await app.open('/settings/account')
  await openMenu(); await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Ash' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t switch to Ash')
  expect(useAppStore.getState().activeProfileId).toBe('qa-profile')
})

it('adds a profile until there are five', async () => {
  const app = createSettingsApp(request)
  await app.open('/settings/device')
  for (const name of ['Four', 'Five']) {
    await openMenu(); await userEvent.click(await screen.findByRole('menuitem', { name: 'Add profile' }))
    await userEvent.type(await screen.findByRole('textbox', { name: 'Name' }), name); await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  }
  await openMenu()
  expect(await screen.findByRole('menuitemcheckbox', { name: 'Five' })).toBeInTheDocument()
  expect(screen.queryByRole('menuitem', { name: 'Add profile' })).toBeNull()
})

it('signs out after saving what is waiting', async () => {
  const app = createSettingsApp(request)
  await app.open('/settings/subtitles/exact')
  fireEvent.change(await screen.findByRole('slider', { name: 'Font scale' }), { target: { value: '1.5' } })
  await openMenu(); await userEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }))
  await waitFor(() => expect(useAppStore.getState().token).toBeNull())
  expect(app.api.state.styles).toMatchObject({ 'qa-profile': { subtitle_size: 1.5 } })
  expect(app.calls.findIndex(call => call.method === 'PUT')).toBeLessThan(app.calls.findIndex(call => call.path === '/api/auth/logout'))
})

it('offers a desktop update once it is ready', async () => {
  const restartToUpdate = vi.fn(async () => {})
  const listeners = new Set<(state: DesktopUpdate) => void>()
  installDesktop({ onUpdate: callback => { listeners.add(callback); return () => { listeners.delete(callback) } }, updateState: async () => ({ kind: 'downloading', version: '0.2.0', percent: 40 }), restartToUpdate })
  await createSettingsApp(request).open('/settings/home')
  await openMenu(); expect(await screen.findByRole('menuitem', { name: 'Settings' })).toBeInTheDocument()
  expect(screen.queryByRole('menuitem', { name: /update/i })).toBeNull()
  act(() => listeners.forEach(listener => listener({ kind: 'ready', version: '0.2.0' })))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Restart to update' }))
  expect(restartToUpdate).toHaveBeenCalledOnce()
})

it('is a dialog of large buttons on a phone', async () => {
  onPhone()
  await createSettingsApp(request).open('/settings/home')
  act(() => screen.getByRole('button', { name: 'Profile and settings' }).click())
  const sheet = await screen.findByRole('dialog', { name: 'Profile and settings' })
  expect(within(sheet).getByRole('button', { name: 'Robin' })).toHaveAttribute('aria-pressed', 'true')
  for (const name of ['Add profile', 'Settings', 'Addons', 'Sign out']) expect(within(sheet).getByRole('button', { name })).toBeInTheDocument()
  await userEvent.click(within(sheet).getByRole('button', { name: 'Juniors' }))
  await waitFor(() => expect(useAppStore.getState().activeProfileId).toBe('qa-third'))
})

it('offers invites to an admin only', async () => {
  const app = createSettingsApp(request)
  const view = await app.open('/settings/account')
  await openMenu()
  const items = (await screen.findAllByRole('menuitem')).map(item => item.textContent)
  expect(items.slice(-3)).toEqual(['Addons', 'Invite someone', 'Sign out'])
  await userEvent.click(screen.getByRole('menuitem', { name: 'Invite someone' }))
  expect(await screen.findByRole('dialog', { name: /Invite/ })).toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Profile and settings' })).toHaveFocus())
  view.unmount()

  resetSettingsApp(); await createSettingsApp(request, 'member').open('/settings/account')
  await waitFor(() => expect(request.mock.calls.some(([path]) => path === '/api/auth/me')).toBe(true))
  await openMenu()
  expect(await screen.findByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument()
  expect(document.body).not.toHaveTextContent(/invite/i)
})
