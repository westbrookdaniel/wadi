import { act, render, screen } from '@testing-library/react'
import { vi } from 'vitest'
import { createSettingsApi } from '../../../../scripts/browser-qa/settings-api.mjs'
import { ApiError } from '@/api/client'
import { useToastStore } from '@/components/ui/toast-context'
import { useAppStore } from '@/store/app-store'
import { useAutoPlayback } from '@/store/auto-playback'
import { useDeviceStore } from '@/store/device-store'
import { router } from '@/router'
import WadiApp from '@/wadi-app'
import { leaveApp } from './leave-app'

type Options = { method?: string; body?: unknown; profileId?: string | null; signal?: AbortSignal; keepalive?: boolean }
type Call = { path: string; method: string; body: unknown; profileId: string | null }

/** The whole app, on a real settings URL, against the same in-memory API the browser checks use. */
export function createSettingsApp(request: ReturnType<typeof vi.fn>, scene = 'settings') {
  const api = createSettingsApi(scene), calls: Call[] = []
  /** Runs before a call is answered: await it to delay the answer, throw to fail it. */
  let before: (call: Call) => unknown = () => {}
  request.mockImplementation(async (path: string, options: Options = {}) => {
    const call = { path, method: options.method ?? 'GET', body: structuredClone(options.body), profileId: options.profileId === undefined ? useAppStore.getState().activeProfileId : options.profileId }
    calls.push(call)
    await before(call)
    const answer = api.handle(call as Parameters<typeof api.handle>[0])
    if (!answer) throw new Error(`No fixture for ${call.method} ${path}`)
    if (answer.status >= 400) throw new ApiError(answer.status, answer.body)
    return structuredClone(answer.body)
  })
  act(() => { useAppStore.setState({ token: 'synthetic', activeProfileId: 'qa-profile', authRevision: useAppStore.getState().authRevision + 1 }) })
  return {
    api, calls,
    before: (hook: typeof before) => { before = hook },
    writes: (path: string) => calls.filter(call => call.method !== 'GET' && call.path === path),
    async open(path: string) {
      await act(async () => { await router.navigate({ href: path }) })
      const view = render(<WadiApp />)
      await screen.findByRole('heading', { level: 1 }, { timeout: 4000 })
      return view
    },
    async go(path: string) { await act(async () => { await router.navigate({ href: path }) }) },
  }
}
export function resetSettingsApp() {
  leaveApp(); delete window.wadiDesktop; vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear()
  useToastStore.setState({ items: [] }); useAutoPlayback.getState().reset()
  useDeviceStore.setState({ askForProfile: false, theme: 'system', size: 100, spoilers: 'off', conversionEnabled: true })
}
export function onPhone() {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width: 800px'), addEventListener: () => {}, removeEventListener: () => {} }))
}
export function installDesktop(overrides: Partial<NonNullable<Window['wadiDesktop']>> = {}) {
  window.wadiDesktop = {
    appVersion: async () => '0.1.4', getStartFullscreen: async () => false, setStartFullscreen: async value => value, onStartFullscreenChanged: () => () => {},
    updateState: async () => ({ kind: 'idle' }), checkUpdates: async () => ({ kind: 'idle' }), downloadUpdate: async () => {}, restartToUpdate: async () => {}, onUpdate: () => () => {},
    onOpenSettings: () => () => {}, openPage: async () => {}, session: async () => true, signIn: async () => true,
    request: async () => ({ status: 200, body: null }), media: async () => null, openExternal: async () => {}, ...overrides,
  }
}
