import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { leaveApp } from '@/test/leave-app'
import { useAppStore } from '@/store/app-store'
import { router } from './router'
import WadiApp from './wadi-app'

const broken = vi.hoisted(() => ({ now: true }))
vi.mock('@/components/app-keyboard-shortcuts', () => ({ AppKeyboardShortcuts: () => { if (broken.now) throw new TypeError('secret of undefined'); return null } }))
vi.mock('@/api/client', () => ({ apiRequest: () => new Promise(() => {}), ApiError: class extends Error {} }))
afterEach(() => { leaveApp(); useAppStore.getState().setToken(null); vi.restoreAllMocks() })

it('has a way on when what is around the pages crashes', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useAppStore.getState().setToken('session'); useAppStore.getState().setActiveProfileId('robin')
  await act(() => router.navigate({ to: '/search' })); render(<WadiApp />)
  expect(await screen.findByText('Something went wrong')).toBeInTheDocument()
  expect(document.body.textContent).not.toContain('secret')
  broken.now = false; fireEvent.click(screen.getByRole('button', { name: 'Go to Home' }))
  expect(await screen.findByLabelText('Loading home page')).toBeInTheDocument()
  await waitFor(() => expect(router.state.location.pathname).toBe('/home'))
})
