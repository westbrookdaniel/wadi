import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AppKeyboardShortcuts } from './app-keyboard-shortcuts'
import { ToastProvider } from './ui/toast'
import { useAppStore } from '@/store/app-store'
import { router } from '@/router'

vi.mock('@/router', () => ({ router: { navigate: vi.fn(async () => {}), state: { location: { pathname: '/search' } } } }))
afterEach(() => { useAppStore.getState().setToken(null); vi.restoreAllMocks(); vi.clearAllMocks() })

it('offers fullscreen, navigation and shortcut help while leaving input and modal keys alone', () => {
  useAppStore.getState().setToken('test-session')
  const fullscreen = vi.fn(async () => {})
  Object.defineProperty(document.documentElement, 'requestFullscreen', { configurable: true, value: fullscreen })
  const { unmount } = render(<ToastProvider><AppKeyboardShortcuts /></ToastProvider>)
  fireEvent.keyDown(document.body, { key: 'f', code: 'KeyF' })
  expect(fullscreen).toHaveBeenCalledOnce()
  fireEvent.keyDown(document.body, { key: '/', code: 'Slash' })
  expect(router.navigate).toHaveBeenCalledWith({ to: '/search' })
  fireEvent.keyDown(document.body, { key: ',', code: 'Comma', ctrlKey: true })
  expect(router.navigate).toHaveBeenCalledWith({ to: '/settings' })
  const input = document.createElement('input'); document.body.append(input)
  fireEvent.keyDown(input, { key: 'f', code: 'KeyF' })
  input.remove()
  expect(fullscreen).toHaveBeenCalledOnce()
  fireEvent.keyDown(document.body, { key: '?', code: 'Slash', shiftKey: true })
  expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
  fireEvent.keyDown(document.body, { key: 'f', code: 'KeyF' })
  expect(fullscreen).toHaveBeenCalledOnce()
  unmount()
})

it('focuses the search box when its page is slow to arrive, unless Search was left first', async () => {
  useAppStore.getState().setToken('test-session')
  const frames = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => requestAnimationFrame(resolve)) }
  const { unmount } = render(<ToastProvider><AppKeyboardShortcuts /></ToastProvider>)
  const box = document.createElement('input'); box.type = 'search'
  fireEvent.keyDown(document.body, { key: '/', code: 'Slash' })
  await frames()
  document.body.append(box)
  await frames()
  expect(box).toHaveFocus()
  box.remove()
  fireEvent.keyDown(document.body, { key: '/', code: 'Slash' })
  await frames()
  router.state.location.pathname = '/settings'
  await frames()
  document.body.append(box)
  await frames()
  expect(box).not.toHaveFocus()
  box.remove(); unmount()
})
