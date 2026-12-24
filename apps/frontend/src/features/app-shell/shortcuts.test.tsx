import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ToastProvider } from '@/components/ui/toast'
import { useToastStore } from '@/components/ui/toast-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/app-store'
import { createSettingsApi } from '../../../../../scripts/browser-qa/settings-api.mjs'
import { AppShell } from './app-shell'

const { request, location } = vi.hoisted(() => ({ request: vi.fn(), location: { pathname: '/home' } }))
vi.mock('@/api/client', async original => ({ ...await original<typeof import('@/api/client')>(), apiRequest: request }))
vi.mock('@tanstack/react-router', async original => ({ ...await original<typeof import('@tanstack/react-router')>(), useLocation: () => location }))
vi.mock('../settings/profile-menu', () => ({ ProfileMenu: () => <button type="button">Profile</button> }))

const ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString()
const episode = (id: string, released: string) => ({ id, title: `Part ${id}`, season: 1, episode: 1, released, releasePrecision: 'instant', releaseState: 'released', releaseConflicting: false, videoIds: [id], addonIds: ['a'], watched: false, position_seconds: 0 })
const show = (id: string, days: number) => ({ media_id: id, title: `Show ${id}`, poster: null, fresh: true, episodes: [episode(`${id}1`, ago(days))] })
let api: ReturnType<typeof createSettingsApi>, phone: boolean
const onNavigate = vi.fn(), onOpenMedia = vi.fn()
const middle = () => screen.getByRole('button', { name: /^Shortcuts/ })
const choices = () => screen.getAllByRole('menuitem').map(item => item.getAttribute('aria-label'))
const menu = () => document.querySelector<HTMLElement>('.shortcuts')!
const cleared = () => (api.state.bells as Record<string, { cleared: string[][] }>)['qa-profile']?.cleared.map(([id]) => id)
const finger = { pointerId: 1, isPrimary: true, button: 0, buttons: 1, pointerType: 'touch' }
function open(activePath = '/home') {
  location.pathname = activePath
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const page = () => <QueryClientProvider client={client}><ToastProvider><TooltipProvider><AppShell activePath={activePath} label="page" onNavigate={onNavigate} onOpenMedia={onOpenMedia}><p>Page</p></AppShell></TooltipProvider></ToastProvider></QueryClientProvider>
  const { rerender } = render(page())
  return { again: () => rerender(page()) }
}
/** jsdom gives events no usable time of their own, so each says when it happened. */
function swipe(target: Element, x: number, y: number, { from = 200, ms = 400 } = {}) {
  for (const [name, share] of [['pointerdown', 0], ['pointermove', .5], ['pointermove', 1], ['pointerup', 1]] as const) {
    const event = new PointerEvent(name, { ...finger, bubbles: true, cancelable: true, clientX: from + x * share, clientY: 300 + y * share })
    Object.defineProperty(event, 'timeStamp', { value: 1000 + ms * share })
    fireEvent(target, event)
  }
}
async function openList() {
  await userEvent.click(await screen.findByRole('button', { name: 'Shortcuts, 2 new' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'New episodes, 2 new' }))
  return screen.findByRole('dialog', { name: 'New episodes' })
}
beforeEach(() => {
  phone = true; Object.assign(document, { elementFromPoint: () => null }); onNavigate.mockClear(); onOpenMedia.mockClear()
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: phone && query === '(max-width: 800px)', addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  api = createSettingsApi(); useAppStore.setState({ activeProfileId: 'qa-profile' })
  Object.assign(api.state, { shows: [show('a', 1), show('b', 2), show('c', 5)], bells: { 'qa-profile': { opened_at: ago(3), cleared: [] } } })
  request.mockImplementation(async (path: string, options: object = {}) => structuredClone(api.handle({ profileId: 'qa-profile', ...options, path } as Parameters<typeof api.handle>[0])!.body))
})
afterEach(() => { cleanup(); useToastStore.setState({ items: [] }); vi.unstubAllGlobals(); Reflect.deleteProperty(document, 'elementFromPoint') })

it('has five buttons on a phone, and every link beside the bell on a wide screen', () => {
  open()
  const names = () => within(screen.getByRole('navigation')).getAllByRole('button').map(button => button.getAttribute('aria-label') ?? button.textContent)
  expect(names()).toEqual(['Home', 'Search', 'Shortcuts', 'Watchlists', 'Profile'])
  expect(screen.queryByRole('button', { name: 'New episodes' })).toBeNull()
  cleanup(); phone = false; open()
  expect(names()).toEqual(['Home', 'Search', 'Watchlists', 'Discover', 'Channels', 'Profile'])
  expect(screen.getByRole('button', { name: 'New episodes' })).toBeInTheDocument(); expect(menu()).toBeNull()
})
it('fans out its choices, moves between them with the keys, and gives the focus back', async () => {
  open()
  const button = await screen.findByRole('button', { name: 'Shortcuts, 2 new' })
  expect(button.querySelector('[data-new]')).not.toBeNull(); expect(menu().dataset.state).toBe('closed'); expect(document.querySelector('[role=menu]')).toBeNull()
  await userEvent.click(button)
  expect(screen.getByRole('menu', { name: 'Shortcuts' })).toBe(menu())
  expect(button).toHaveAttribute('aria-expanded', 'true'); expect(menu().dataset.state).toBe('open')
  expect(choices()).toEqual(['Channels', 'New episodes, 2 new', 'Discover'])
  const focused = () => document.activeElement?.getAttribute('aria-label')
  expect(focused()).toBe('Channels')
  await userEvent.keyboard('{ArrowRight}{ArrowDown}'); expect(focused()).toBe('Discover')
  await userEvent.keyboard('{ArrowRight}'); expect(focused()).toBe('Channels')
  await userEvent.keyboard('{ArrowLeft}'); expect(focused()).toBe('Discover')
  await userEvent.keyboard('{Home}'); expect(focused()).toBe('Channels')
  await userEvent.keyboard('{Escape}')
  expect(menu().dataset.state).toBe('closed'); expect(button).toHaveFocus()
  await userEvent.keyboard('{Enter}'); expect(menu().dataset.state).toBe('open')
  await userEvent.keyboard('{ArrowLeft}{Enter}')
  expect(onNavigate).toHaveBeenCalledWith('/discover'); expect(menu().dataset.state).toBe('closed')
})
it('closes with its own button, a press beside it or on the bar, and on another page', async () => {
  const { again } = open(), state = () => menu().dataset.state
  await userEvent.click(middle()); expect(state()).toBe('open')
  await userEvent.click(middle()); expect(state()).toBe('closed')
  await userEvent.click(middle()); await userEvent.click(menu().firstElementChild!); expect(state()).toBe('closed')
  await userEvent.click(middle()); await userEvent.click(screen.getByRole('button', { name: 'Watchlists' })); expect(state()).toBe('closed')
  expect(onNavigate).toHaveBeenCalledWith('/watchlists')
  await userEvent.click(middle()); expect(state()).toBe('open')
  location.pathname = '/media/movie/film'; again(); expect(state()).toBe('closed')
})
it('takes a choice in one press that slides to it, and stays open when let go beside them', () => {
  open()
  const at = (element: Element | null) => { Object.assign(document, { elementFromPoint: () => element }) }
  const discover = () => screen.getByRole('menuitem', { name: 'Discover', hidden: true })
  at(document.body); fireEvent.pointerDown(middle(), finger); fireEvent.pointerMove(middle(), finger); fireEvent.pointerUp(middle(), finger); fireEvent.click(middle(), { detail: 1 })
  expect(menu().dataset.state).toBe('open')
  fireEvent.pointerDown(middle(), finger); fireEvent.pointerUp(middle(), finger); fireEvent.click(middle(), { detail: 1 })
  expect(menu().dataset.state).toBe('closed'); expect(onNavigate).not.toHaveBeenCalled()
  fireEvent.pointerDown(middle(), finger); at(discover().firstElementChild); fireEvent.pointerMove(middle(), finger)
  expect(discover()).toHaveAttribute('data-over')
  fireEvent.pointerUp(middle(), finger); fireEvent.click(middle(), { detail: 1 })
  expect(onNavigate).toHaveBeenCalledExactlyOnceWith('/discover'); expect(menu().dataset.state).toBe('closed')
  fireEvent.pointerDown(middle(), finger); fireEvent.pointerCancel(middle(), finger)
  expect(menu().dataset.state).toBe('closed')
})
it('listens to one finger, and leaves only the bar and the choices to read', () => {
  open()
  const discover = screen.getByRole('menuitem', { name: 'Discover', hidden: true }), page = () => screen.queryByRole('main')?.hasAttribute('inert'), second = { ...finger, pointerId: 2, isPrimary: false }
  expect(page()).toBe(false)
  fireEvent.pointerDown(middle(), finger); expect(page()).toBe(true)
  Object.assign(document, { elementFromPoint: () => discover })
  fireEvent.pointerDown(middle(), second); fireEvent.pointerMove(middle(), second); expect(discover).not.toHaveAttribute('data-over')
  fireEvent.pointerUp(middle(), second); fireEvent.pointerCancel(middle(), second)
  expect(onNavigate).not.toHaveBeenCalled(); expect(menu().dataset.state).toBe('open')
  fireEvent.pointerUp(middle(), finger); expect(onNavigate).toHaveBeenCalledExactlyOnceWith('/discover'); expect(page()).toBe(false)
})
it.each([['/channels', true], ['/discover', true], ['/home', false], ['/watchlists', false]])('shows as the current one on %s: %s', (path, current) => {
  open(path)
  expect(middle().hasAttribute('aria-current')).toBe(current)
  expect(screen.queryAllByRole('menuitem', { hidden: true, current: 'page' })).toHaveLength(current ? 1 : 0)
})
it('leaves New episodes out when they are off', async () => {
  Object.assign(api.state, { layouts: { 'qa-profile': { pages: { home: { order: [], hidden: ['new_episodes'] } } } } })
  open()
  await waitFor(() => expect(menu().dataset.shortcuts).toBe('2'))
  await userEvent.click(middle())
  expect(choices()).toEqual(['Channels', 'Discover']); expect(middle()).toHaveAccessibleName('Shortcuts')
})
it('opens the list as a sheet, where a line swiped sideways is cleared and can come back', async () => {
  open()
  const sheet = await openList(), lines = () => within(sheet).getAllByRole('listitem')
  expect(sheet).toHaveFocus(); expect(sheet).toHaveAttribute('data-sheet'); expect(within(sheet).queryByRole('heading', { level: 3 })).toBeNull()
  swipe(lines()[0], -30, 0, { ms: 2000 }); swipe(lines()[0], 200, 0, { from: 10 }); swipe(lines()[0], 5, 40, { ms: 2000 })
  await act(() => new Promise(resolve => setTimeout(resolve, 250)))
  expect(lines()).toHaveLength(3); expect(onOpenMedia).not.toHaveBeenCalled()
  swipe(lines()[0], -150, 10)
  await waitFor(() => expect(lines()).toHaveLength(2)); expect(sheet).toBeInTheDocument()
  await waitFor(() => expect(cleared()).toEqual(['a']))
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(lines()).toHaveLength(3))
  expect(lines()[0].style.opacity).toBe('')
  await userEvent.click(within(sheet).getByRole('button', { name: 'Clear Show b' }))
  await waitFor(() => expect(cleared()).toEqual(['b']))
})
it('closes the list by pulling a line down, and opens an episode from it', async () => {
  open()
  swipe(within(await openList()).getAllByRole('listitem')[0], 5, 200)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(middle()).toHaveFocus(); expect(middle()).toHaveAccessibleName('Shortcuts'); expect(cleared()).toEqual([])
  await userEvent.click(middle()); await userEvent.click(screen.getByRole('menuitem', { name: 'New episodes' }))
  await userEvent.click(within((await screen.findAllByRole('listitem'))[0]).getAllByRole('button')[0])
  expect(onOpenMedia).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), 'a1')
})
