import { act, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { createSettingsApp, installDesktop, onPhone, resetSettingsApp } from '@/test/settings-app'

const request = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', async original => ({ ...await original<typeof import('@/api/client')>(), apiRequest: request }))
afterEach(resetSettingsApp)

const addon = (host: string, name: string) => ({ transportUrl: `https://${host}.example.test/PRIVATE/manifest.json`, manifest: { id: host, name, resources: ['stream'], types: ['movie'] } })
const film = (index: number, state = {}) => ({ _id: `tt${index}`, type: 'movie', name: `Film ${index}`, removed: false, temp: false, _ctime: '2025-01-01T00:00:00Z', _mtime: '2025-01-01T00:00:00Z', state })
const contents = { email: 'maya@example.test', authKey: 'SECRET', addons: [addon('maple', 'Maple'), addon('silent', 'Old Harbour'), { transportUrl: 'https://film-shelf.example.test/manifest.json', manifest: { name: 'Film Shelf' } }],
  library: [...Array.from({ length: 3 }, (_, index) => film(index)), { ...film(3, { timesWatched: 1 }), temp: true }, { ...film(4, { timeOffset: 60_000, duration: 600_000 }), temp: true }] }
const file = (value: unknown = contents, name = 'stremioExport.json') => new File([typeof value === 'string' ? value : JSON.stringify(value)], name, { type: 'application/json' })

async function start(scene?: string) {
  const app = createSettingsApp(request, scene)
  await app.open('/settings/addons')
  await screen.findByText(scene === 'empty' ? 'No addons yet' : 'Film Shelf')
  // Only one at a time, in the empty box while there are no addons.
  await userEvent.click(screen.getByRole('button', { name: 'Import from' }))
  await userEvent.click(await screen.findByRole(document.querySelector('[role=menu]') ? 'menuitem' : 'button', { name: 'Stremio' }))
  return { app, dialog: await screen.findByRole('dialog', { name: 'Import from Stremio' }) }
}
const choose = (dialog: HTMLElement, value = file()) => userEvent.upload(dialog.querySelector<HTMLInputElement>('input[type=file]')!, value)
const count = (dialog: HTMLElement, label: string) => within(dialog).getByText(label, { selector: 'span' }).parentElement!

describe('Import from Stremio', () => {
  it('shows what is in the file, and brings over what is chosen', async () => {
    const { app, dialog } = await start()
    expect(within(dialog).getByRole('link', { name: 'Open Stremio’s settings' })).toHaveAttribute('href', 'https://web.stremio.com/#/settings/account')
    expect(within(dialog).queryByRole('button', { name: 'Export' })).toBeNull()
    await choose(dialog)
    expect(count(dialog, 'Addons')).toHaveTextContent('2 new'); expect(count(dialog, 'Library')).toHaveTextContent('3'); expect(count(dialog, 'Watch history')).toHaveTextContent('2')
    expect(within(within(dialog).getByRole('list', { name: 'Addons in the file' })).getAllByRole('listitem').map(item => item.querySelector('.sr-only')!.textContent)).toEqual(['Maple', 'Old Harbour', 'Film Shelf, already added'])
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'For' }), 'Ash')
    await userEvent.click(within(dialog).getByRole('switch', { name: 'Library' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Import' }))

    expect(await within(dialog).findByRole('button', { name: 'Done' })).toHaveFocus()
    expect(count(dialog, 'Addons')).toHaveTextContent('1 of 2'); expect(within(dialog).queryByText('Library')).toBeNull(); expect(count(dialog, 'Watch history')).toHaveTextContent('2')
    expect(app.writes('/api/import/library')).toEqual([])
    expect(app.writes('/api/import/history')).toMatchObject([{ profileId: 'qa-second', body: { ask: true, items: [{ id: 'tt3', watched: true }, { id: 'tt4', position: 60, duration: 600 }] } }])
    expect(JSON.stringify(app.calls)).not.toMatch(/maya|SECRET/)
    expect(document.body.textContent).not.toMatch(/PRIVATE/)

    expect(within(dialog).getByText('Didn’t answer')).toBeInTheDocument()
    Object.assign(app.api.state, { awake: true })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try Old Harbour again' }))
    await waitFor(() => expect(within(dialog).queryByText('Old Harbour')).toBeNull())
    expect(count(dialog, 'Addons')).not.toHaveTextContent('of')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(within(screen.getByRole('list', { name: 'Your addons' })).getAllByRole('listitem')).toHaveLength(5)
  })

  it('takes a dropped file anywhere, and stays when it is the wrong one', async () => {
    const { dialog } = await start(), zone = dialog.querySelector('label')!
    const drag = (type: 'dragOver' | 'drop', dropped: File, target: Element = document.body) => { const event = createEvent[type](target, { dataTransfer: { types: ['Files'], files: [dropped] } }); fireEvent(target, event); return event }
    expect(drag('dragOver', file()).defaultPrevented).toBe(true)
    expect(zone).toHaveAttribute('data-over')
    expect(drag('drop', file('<html>', 'page.html')).defaultPrevented).toBe(true)
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('That isn’t a Stremio export.')
    expect(zone).not.toHaveAttribute('data-over')
    drag('drop', file({ library: [] }))
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('There’s nothing to import in that file.'))
    const huge = file(); Object.defineProperty(huge, 'size', { value: 65 * 1024 * 1024 })
    drag('drop', huge)
    expect(await within(dialog).findByText('That file is too big to be a Stremio export.')).toBeInTheDocument()
    drag('drop', file(), dialog)
    expect(await within(dialog).findByRole('button', { name: 'Import' })).toBeEnabled()
    // Later on a file must not open in place of the page.
    expect(drag('drop', file('<html>')).defaultPrevented).toBe(true)
    expect(within(dialog).getByRole('button', { name: 'Import' })).toBeEnabled()
  })

  it('goes on from where it failed', async () => {
    const { app, dialog } = await start()
    await choose(dialog, file({ library: Array.from({ length: 1200 }, (_, index) => film(index)) }))
    let sent = 0
    app.before(call => { if (call.path === '/api/import/library' && ++sent === 2) throw new ApiError(503, null) })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Import' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Wadi is temporarily unavailable.')
    expect(count(dialog, 'Library')).toHaveTextContent('500 of 1,200')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }))
    await within(dialog).findByRole('button', { name: 'Done' })
    expect(app.writes('/api/import/library').map(call => (call.body as { items: unknown[] }).items.length)).toEqual([500, 500, 500, 200])
  })

  it('shows how far it is, ignores a stray click, and stops when closed', async () => {
    const { app, dialog } = await start(), hold = Promise.withResolvers<void>()
    await choose(dialog, file({ library: Array.from({ length: 1200 }, (_, index) => film(index)) }))
    app.before(call => call.path === '/api/import/library' && app.writes(call.path).length === 2 ? hold.promise : undefined)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Import' }))
    await waitFor(() => expect(within(dialog).getByRole('progressbar', { name: 'Library' })).toHaveAttribute('aria-valuenow', '500'))
    fireEvent.pointerDown(document.querySelector('[data-slot=dialog-overlay]')!)
    expect(within(dialog).getByRole('progressbar')).toBeInTheDocument()
    await userEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[0])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await act(async () => { hold.resolve(); await new Promise(resolve => setTimeout(resolve, 20)) })
    expect(app.writes('/api/import/library')).toHaveLength(2)
  })

  it('starts from an account without addons, and stays open when the first arrive', async () => {
    const { app, dialog } = await start('empty')
    await choose(dialog)
    expect(within(dialog).queryByRole('combobox', { name: 'For' })).toBeNull()
    expect(count(dialog, 'Addons')).toHaveTextContent('3 new')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Import' }))
    await waitFor(() => expect(app.api.state.addons).toHaveLength(2))
    await waitFor(() => expect(screen.queryByText('No addons yet')).toBeNull())
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Import from' })).toHaveFocus())
  })

  it('works on a phone, and outside the app on the desktop', async () => {
    onPhone()
    const openExternal = vi.fn(async () => {}), { dialog } = await start()
    expect(dialog).toHaveAttribute('data-sheet'); expect(within(dialog).queryByText(/Drop/)).toBeNull()
    installDesktop({ openExternal })
    await userEvent.click(within(dialog).getByRole('link', { name: 'Open Stremio’s settings' }))
    expect(openExternal).toHaveBeenCalledWith('https://web.stremio.com/#/settings/account')
    delete window.wadiDesktop
    await userEvent.upload(within(dialog).getByLabelText('Choose the file'), file())
    expect(await within(dialog).findByRole('button', { name: 'Import' })).toBeEnabled()
  })
})
