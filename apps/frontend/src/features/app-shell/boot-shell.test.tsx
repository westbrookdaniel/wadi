import { render } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { LAST_VISIT_KEY, useAppStore } from '@/store/app-store'
import { useDeviceStore } from '@/store/device-store'
import { unknownColour } from '../../../shared/avatars.js'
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
  useDeviceStore.setState({ askForProfile: false, theme: 'system' })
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
  useDeviceStore.setState({ askForProfile: true }); expect(boot()).toBeUndefined()
  sessionStorage.setItem('wadi.profile.selected_token', 'session'); expect(boot()).toBe('home')
  useAppStore.getState().setToken(null); expect(boot()).toBe('auth')
})
it('starts on the channel the phone closed Wadi on, without Home’s frame, also when it first asks who is watching', () => {
  const now = Date.now() / 1000, before = history.length
  localStorage.setItem('wadi.last-channel', JSON.stringify({ profile: 'alice', channel: 'a&b', at: now - 60, keep: now + 60 }))
  localStorage.setItem('wadi.device.playback.v1', JSON.stringify({ stream_action: 'external' }))
  for (const path of ['/', '/home']) { expect(boot(path)).toBe('channel'); expect(location.pathname + location.search).toBe('/channels/watch?channel=a%26b') }
  expect(history.length).toBe(before + 2)
  expect(boot('/settings')).toBe('app'); expect(location.pathname).toBe('/settings')
  useDeviceStore.setState({ askForProfile: true }); expect(boot('/')).toBe('channel')
})
it('starts on the opening screen background only when a saved stream is being opened', () => {
  expect(boot('/media/movie/film?manual=true&playback=key')).toBeUndefined()
  sessionStorage.setItem('wadi.playback.alice.key', '{}')
  expect(boot('/media/movie/film?manual=true&playback=key')).toBe('player')
  useDeviceStore.setState({ askForProfile: true }); expect(boot('/media/movie/film?playback=key')).toBeUndefined()
})
it('opens the normal app, with the other settings kept, where the removed TV mode was on', async () => {
  localStorage.setItem('wadi.device', JSON.stringify({ state: { tvMode: true, askForProfile: false, theme: 'dark', detectPlaceholderClips: false, conversionEnabled: false }, version: 0 }))
  expect(boot('/')).toBe('home')
  expect(document.documentElement).toHaveClass('dark')
  expect(document.documentElement).not.toHaveClass('tv-mode')
  await useDeviceStore.persist.rehydrate()
  expect(useDeviceStore.getState()).toMatchObject({ askForProfile: false, theme: 'dark', detectPlaceholderClips: false, conversionEnabled: false })
  useDeviceStore.setState({ detectPlaceholderClips: true, conversionEnabled: true })
})
it('applies the saved theme before the first paint', () => {
  useDeviceStore.setState({ theme: 'dark' }); boot()
  expect(document.documentElement).toHaveClass('dark')
  useDeviceStore.setState({ theme: 'light' }); boot()
  expect(document.documentElement).not.toHaveClass('dark')
})
it('shows the profile as the app will, from its last visit only', () => {
  const root = document.documentElement.style
  const shown = (look: object, profileId = 'alice') => {
    localStorage.setItem(LAST_VISIT_KEY, JSON.stringify({ profileId, entries: [[['profiles'], 0, [{ id: 'bob', name: 'Bob', avatar_key: 'avatar-owl', theme_color: null }, { id: 'alice', name: ' alice', avatar_key: 'avatar-1', theme_color: null, ...look }]]] }))
    root.removeProperty('--boot-picture'); root.removeProperty('--boot-letter')
    expect(boot('/')).toBe('home')
    return [root.getPropertyValue('--boot-picture'), root.getPropertyValue('--boot-letter')]
  }
  expect(shown({ avatar_key: 'avatar-camel', theme_color: 'red' })).toEqual(['#fac2a5 url(/avatars/camel.webp) center/cover', ''])
  expect(shown({ avatar_key: 'avatar-2' })).toEqual(['#397d91', '"A"'])
  expect(shown({ theme_color: '#123456', name: '🦊 Fox' })).toEqual(['#123456', '"🦊"'])
  expect(shown({ avatar_key: 'avatar-zebra', name: '"' })).toEqual([unknownColour, '"\\""'])
  // Its image may be gone, so there is only the circle it loads in.
  expect(shown({ avatar_key: 'https://example.invalid/me.png' })).toEqual([unknownColour, ''])
  expect(shown({ avatar_key: 'avatar-camel' }, 'bob')).toEqual(['', ''])
  localStorage.setItem(LAST_VISIT_KEY, 'x'); expect(boot('/')).toBe('home')
})
it('holds nothing personal and nothing to click', () => {
  localStorage.setItem(LAST_VISIT_KEY, 'x')
  const { container } = render(<BootShell />)
  expect(container.querySelector('button, a')).toBeNull()
})
it('leaves the bell out of the frame when the last visit had none', () => {
  const visit = (hidden: string[]) => localStorage.setItem(LAST_VISIT_KEY, JSON.stringify({ entries: [[['browse-layout'], 1, { pages: { home: { order: ['new_episodes'], hidden } } }]] }))
  delete document.documentElement.dataset.bootBell
  visit(['other']); boot(); expect(document.documentElement.dataset.bootBell).toBeUndefined()
  visit(['other', 'new_episodes']); boot(); expect(document.documentElement.dataset.bootBell).toBe('off')
  delete document.documentElement.dataset.bootBell
})
