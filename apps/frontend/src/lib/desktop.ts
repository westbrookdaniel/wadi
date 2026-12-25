export type DesktopUpdate =
  | { kind: 'idle'; /** Set once a check found nothing newer. */ current?: boolean }
  | { kind: 'checking' }
  | { kind: 'downloading'; version: string; percent: number }
  | { kind: 'ready'; version: string }
  /** Out, but this copy of Wadi can only be replaced by hand. */
  | { kind: 'available'; version: string }
  | { kind: 'error'; message: string }
export type DesktopBridge = {
  appVersion: () => Promise<string>
  getStartFullscreen: () => Promise<boolean>
  setStartFullscreen: (value: boolean) => Promise<boolean>
  onStartFullscreenChanged: (callback: (value: boolean) => void) => () => void
  /** The window's own zoom in percent, and its colour while a page loads. Kept for the next start. */
  setLook?: (look: { size?: number; background?: string }) => Promise<void>
  /** The zoom in the View menu: one step up or down, or 0 for the usual size. */
  onSizeStep?: (callback: (step: -1 | 0 | 1) => void) => () => void
  updateState: () => Promise<DesktopUpdate>
  checkUpdates: () => Promise<DesktopUpdate>
  downloadUpdate: () => Promise<void>
  restartToUpdate: () => Promise<void>
  onUpdate: (callback: (state: DesktopUpdate) => void) => () => void
  onOpenSettings: (callback: () => void) => () => void
  openPage: (path: '/terms' | '/privacy') => Promise<void>
  session: () => Promise<boolean>
  signIn: () => Promise<boolean>
  request: (path: string, options: { method?: string; body?: unknown; profileId?: string | null; requestId?: string }) => Promise<{ status: number; body: unknown }>
  cancelRequest?: (requestId: string) => Promise<void>
  media: (action: 'start' | 'stop' | 'status' | 'progress' | 'resource', payload: unknown) => Promise<unknown>
  openExternal: (url: string) => Promise<void>
  copyStreamLink?: (url: string) => Promise<void>
}
declare global { interface Window { wadiDesktop?: DesktopBridge } }
export function desktopBridge() { return typeof window === 'undefined' ? undefined : window.wadiDesktop }
