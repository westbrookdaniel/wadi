import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

describe('a search page that is slow to arrive', () => {
  const frames = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => requestAnimationFrame(resolve)) }
  const add = (tag: string, id = '') => { const element = document.createElement(tag); element.id = id; document.body.append(element); return element }
  const slash = async () => { fireEvent.keyDown(document.body, { key: '/', code: 'Slash' }); await frames() }
  beforeEach(() => { router.state.location.pathname = '/search'; useAppStore.getState().setToken('test-session'); render(<ToastProvider><AppKeyboardShortcuts /></ToastProvider>) })
  afterEach(() => { cleanup(); document.body.replaceChildren() })
  it('has its box focused once it is there', async () => {
    await slash()
    const box = add('input', 'catalog-search'); await frames()
    expect(box).toHaveFocus()
  })
  it('takes no focus after Search was left, even for a page with a search box of its own', async () => {
    await slash()
    router.state.location.pathname = '/settings'
    const settings = add('input'); settings.setAttribute('type', 'search'); await frames()
    const box = add('input', 'catalog-search'); await frames()
    expect(settings).not.toHaveFocus(); expect(box).not.toHaveFocus()
  })
  it('takes no focus from something chosen in the meantime', async () => {
    await slash()
    const other = add('button'); other.focus(); await frames()
    add('input', 'catalog-search'); await frames()
    expect(other).toHaveFocus()
  })
})
