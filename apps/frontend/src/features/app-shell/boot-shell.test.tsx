import { render } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { LAST_VISIT_KEY, useAppStore } from '@/store/app-store'
import { useDeviceStore } from '@/store/device-store'
import { BootShell, bootScript } from './boot-shell'

const boot = (path = '/') => {
  history.replaceState(null, '', path)
  delete document.documentElement.dataset.boot
  document.documentElement.className = ''
  new Function(bootScript)()
  return document.documentElement.dataset.boot
}
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  useDeviceStore.setState({ askForProfile: false, tvMode: false, theme: 'system' })
  useAppStore.getState().setToken('session'); useAppStore.getState().setActiveProfileId('alice')
})
it('shows the frame for a saved session and profile', () => {
  expect(boot('/')).toBe('home')
  expect(boot('/home')).toBe('home')
  expect(boot('/media/movie/film')).toBe('app')
  expect(boot('/settings/account')).toBe('app')
})
it('stays hidden for visitors, pages of their own and anything that opens differently', () => {
  expect(boot('/login')).toBeUndefined()
  expect(boot('/media/movie/film?playback=1')).toBeUndefined()
  useDeviceStore.setState({ tvMode: true }); expect(boot()).toBeUndefined()
  useDeviceStore.setState({ tvMode: false, askForProfile: true }); expect(boot()).toBeUndefined()
  sessionStorage.setItem('wadi.profile.selected_token', 'session'); expect(boot()).toBe('home')
  useAppStore.getState().setToken(null); expect(boot()).toBeUndefined()
})
it('starts on the opening screen background only when a saved stream is being opened', () => {
  expect(boot('/media/movie/film?manual=true&playback=key')).toBeUndefined()
  sessionStorage.setItem('wadi.playback.alice.key', '{}')
  expect(boot('/media/movie/film?manual=true&playback=key')).toBe('player')
  useDeviceStore.setState({ tvMode: true }); expect(boot('/media/movie/film?playback=key')).toBe('player')
  useDeviceStore.setState({ tvMode: false, askForProfile: true }); expect(boot('/media/movie/film?playback=key')).toBeUndefined()
})
it('applies the saved theme before the first paint', () => {
  useDeviceStore.setState({ theme: 'dark' }); boot()
  expect(document.documentElement).toHaveClass('dark')
  useDeviceStore.setState({ theme: 'light' }); boot()
  expect(document.documentElement).not.toHaveClass('dark')
})
it('holds nothing personal and nothing to click', () => {
  localStorage.setItem(LAST_VISIT_KEY, 'x')
  const { container } = render(<BootShell />)
  expect(container.querySelector('button, a')).toBeNull()
})
