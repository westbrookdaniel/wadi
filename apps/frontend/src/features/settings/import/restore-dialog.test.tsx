import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { createSettingsApp, onPhone, resetSettingsApp } from '@/test/settings-app'

const request = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', async original => ({ ...await original<typeof import('@/api/client')>(), apiRequest: request }))
afterEach(resetSettingsApp)

const at = '2025-01-01T10:00:00.000Z'
const person = (id: string, name: string) => ({ id, name, avatar_key: 'avatar-2', theme_color: null, created_at: at })
const seen = (profile: string, count: number) => Array.from({ length: count }, (_, index) => ({ profile_id: profile, media_type: 'movie', media_id: `tt${index}`, watched: 1, updated_at: at }))
// Robin is in the account of the fixture. Wren is not.
const contents = { version: 1, account: { email: 'maya@example.test' }, profiles: [person('old-1', 'Robin'), person('old-2', 'Wren')],
  addons: ['maple', 'silent'].map(host => ({ id: `old-${host}`, source_url: `https://${host}.example.test/PRIVATE/manifest.json`, manifest_json: JSON.stringify({ id: host, name: host === 'maple' ? 'Maple' : 'Old Harbour' }), config_json: null })),
  lists: [{ id: 'l1', profile_id: 'old-1', name: 'Saved', created_at: at }, { id: 'l2', profile_id: 'old-2', name: 'Friday', created_at: at }], list_items: [{ list_id: 'l2', profile_id: 'old-2', media_type: 'movie', media_id: 'tt1', title: 'Film', created_at: at }],
  watch_states: [...seen('old-1', 700), ...seen('old-2', 2)], channels: [{ id: 'c1', profile_id: 'old-2', kind: 'own', name: 'Friday', number: 4, config_json: JSON.stringify({ sources: [{ list: 'l2', name: 'Friday' }] }) }], user_settings: [{ profile_id: 'old-1' }, { profile_id: 'old-2' }],
  cleared_episodes: [{ profile_id: 'old-2', media_id: 'tt1', video_id: 'tt1:1:1', cleared_at: at }], new_episodes_opened: [{ profile_id: 'old-1', opened_at: at }] }
const file = (value: unknown = contents) => new File([typeof value === 'string' ? value : JSON.stringify(value)], 'wadi-account.json', { type: 'application/json' })

async function start(state = {}) {
  const app = createSettingsApp(request)
  Object.assign(app.api.state, state)
  await app.open('/settings/account')
  await userEvent.click(await screen.findByRole('button', { name: 'Restore your data' }))
  return { app, dialog: await screen.findByRole('dialog', { name: 'Restore from Wadi' }) }
}
const choose = (dialog: HTMLElement, value = file()) => userEvent.upload(dialog.querySelector<HTMLInputElement>('input[type=file]')!, value)
const row = (dialog: HTMLElement, label: string) => within(dialog).getByText(label, { selector: 'span' }).parentElement!
const toggle = (dialog: HTMLElement, name: string) => within(dialog).getByRole('switch', { name })
const restore = (dialog: HTMLElement) => userEvent.click(within(dialog).getByRole('button', { name: 'Restore' }))

describe('Restore from Wadi', () => {
  it('puts everything back, each thing in its own profile', async () => {
    const { app, dialog } = await start()
    await choose(dialog)
    await within(dialog).findByRole('switch', { name: 'Settings' })
    for (const [label, count] of [['Profiles', '1 new'], ['Lists', '2'], ['Watch history', '702'], ['Channels', '1'], ['Addons', '2 new']]) { expect(row(dialog, label)).toHaveTextContent(label + count); expect(toggle(dialog, label)).toBeChecked() }
    expect(toggle(dialog, 'Settings')).toBeChecked()
    await restore(dialog)
    expect(await within(dialog).findByRole('button', { name: 'Done' })).toHaveFocus()

    const wren = app.api.state.profiles.at(-1)!
    expect(wren.name).toBe('Wren')
    expect(app.writes('/api/restore/lists')).toMatchObject([{ profileId: 'qa-profile', body: { version: 1, create: true, items: [{ id: 'l1' }] } }, { profileId: wren.id, body: { items: [{ id: 'l2' }] } }])
    expect(app.writes('/api/restore/items')).toMatchObject([{ profileId: wren.id, body: { items: [{ list: 'l2-here', id: 'tt1' }] } }])
    expect(app.writes('/api/restore/history').map(call => [call.profileId, (call.body as { items: unknown[] }).items.length])).toEqual([['qa-profile', 500], ['qa-profile', 200], [wren.id, 2]])
    expect(app.writes('/api/restore/cleared')).toMatchObject([{ profileId: wren.id, body: { items: [{ show: 'tt1', video: 'tt1:1:1', at }] } }])
    expect(app.writes('/api/restore/opened')).toMatchObject([{ profileId: 'qa-profile', body: { items: [{ at }] } }])
    expect(app.writes('/api/restore/channels')).toMatchObject([{ profileId: wren.id, body: { lists: { l2: 'l2-here' } } }])
    expect(app.writes('/api/restore/settings')).toMatchObject([{ profileId: 'qa-profile', body: { addons: { 'old-maple': expect.stringContaining('added-') } } }, { profileId: wren.id }])
    expect(JSON.stringify(app.calls)).not.toMatch(/maya/); expect(document.body.textContent).not.toMatch(/PRIVATE/)

    expect(row(dialog, 'Profiles')).toHaveTextContent('Profiles1'); expect(row(dialog, 'Addons')).toHaveTextContent('1 of 2')
    Object.assign(app.api.state, { awake: true })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try Old Harbour again' }))
    await waitFor(() => expect(row(dialog, 'Addons')).not.toHaveTextContent('of'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Restore your data' })).toHaveFocus())
  })

  it('puts an addon that answers later in its place, and not when settings were left out', async () => {
    for (const off of [false, true]) {
      const { app, dialog } = await start()
      await choose(dialog)
      if (off) await userEvent.click(await within(dialog).findByRole('switch', { name: 'Settings' }))
      else await within(dialog).findByRole('switch', { name: 'Settings' })
      await restore(dialog)
      await within(dialog).findByRole('button', { name: 'Done' })
      const before = app.writes('/api/restore/settings')
      expect(before).toHaveLength(off ? 0 : 2)
      for (const call of before) expect((call.body as { addons: object }).addons).not.toHaveProperty('old-silent')
      Object.assign(app.api.state, { awake: true })
      await userEvent.click(within(dialog).getByRole('button', { name: 'Try Old Harbour again' }))
      await waitFor(() => expect(row(dialog, 'Addons')).not.toHaveTextContent('of'))
      if (!off) await waitFor(() => expect(app.writes('/api/restore/settings')).toHaveLength(4))
      expect(await within(dialog).findByRole('button', { name: 'Done' })).toBeInTheDocument()
      expect(app.writes('/api/restore/settings').slice(before.length)).toMatchObject(off ? [] : Array(2).fill({ body: { addons: { 'old-silent': expect.any(String), 'old-maple': expect.any(String) } } }))
      expect(app.writes('/api/restore/history')).toHaveLength(3)
      resetSettingsApp(); request.mockReset()
    }
  })

  it('leaves settings that are here alone, and without new profiles only fills in the others', async () => {
    const { app, dialog } = await start({ chosen: true })
    await choose(dialog)
    expect(await within(dialog).findByRole('switch', { name: 'Settings' })).not.toBeChecked()
    await userEvent.click(toggle(dialog, 'Profiles'))
    expect(row(dialog, 'Lists')).toHaveTextContent('Lists1'); expect(row(dialog, 'Watch history')).toHaveTextContent('700')
    expect(toggle(dialog, 'Channels')).toBeDisabled(); expect(toggle(dialog, 'Channels')).not.toBeChecked()
    await userEvent.click(toggle(dialog, 'Addons'))
    await restore(dialog)
    await within(dialog).findByRole('button', { name: 'Done' })
    expect(new Set(app.calls.filter(call => call.path.startsWith('/api/restore/')).map(call => `${call.path} ${call.profileId}`))).toEqual(new Set(['/api/restore/lists qa-profile', '/api/restore/history qa-profile', '/api/restore/opened qa-profile']))
    for (const label of ['Profiles', 'Channels', 'Addons', 'Settings']) expect(within(dialog).queryByText(label)).toBeNull()
  })

  it('says how many profiles there was room for, and leaves the rest out', async () => {
    const { app, dialog } = await start(), names = ['Robin', 'Wren', 'Finch', 'Heron', 'Plover']
    await choose(dialog, file({ version: 1, profiles: names.map((name, index) => person(`old-${index}`, name)), watch_states: names.flatMap((_, index) => seen(`old-${index}`, 1)) }))
    await within(dialog).findByRole('switch', { name: 'Profiles' })
    for (const label of ['Lists', 'Channels', 'Addons', 'Settings']) expect(within(dialog).queryByText(label)).toBeNull()
    await restore(dialog)
    await within(dialog).findByRole('button', { name: 'Done' })
    expect(app.api.state.profiles).toHaveLength(5)
    expect(row(dialog, 'Profiles')).toHaveTextContent('2 of 4'); expect(row(dialog, 'Watch history')).toHaveTextContent('3 of 5')
  })

  it('refuses other files, and goes on from where it failed', async () => {
    const { app, dialog } = await start()
    for (const [value, words] of [['<html>', 'That isn’t a Wadi download.'], [{ version: 2, profiles: [] }, 'That file is from another version of Wadi.'], [{ version: 1, profiles: [] }, 'There’s nothing to restore in that file.']] as const) {
      await choose(dialog, file(value))
      expect(await within(dialog).findByText(words)).toBeInTheDocument()
    }
    await choose(dialog)
    await within(dialog).findByRole('switch', { name: 'Settings' })
    let sent = 0
    app.before(call => { if (call.path === '/api/restore/history' && ++sent === 2) throw new ApiError(503, null) })
    await restore(dialog)
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Wadi is temporarily unavailable.')
    expect(row(dialog, 'Watch history')).toHaveTextContent('500 of 702')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }))
    await within(dialog).findByRole('button', { name: 'Done' })
    expect(app.writes('/api/restore/history')).toHaveLength(4); expect(app.writes('/api/restore/profiles')).toHaveLength(1)
  })

  it('opens from Addons too, and is a sheet on a phone', async () => {
    onPhone()
    const app = createSettingsApp(request)
    await app.open('/settings/addons')
    await userEvent.click(await screen.findByRole('button', { name: 'Import from' }))
    await userEvent.click(await screen.findByRole(document.querySelector('[role=menu]') ? 'menuitem' : 'button', { name: 'Wadi' }))
    const dialog = await screen.findByRole('dialog', { name: 'Restore from Wadi' })
    expect(dialog).toHaveAttribute('data-sheet')
    await userEvent.upload(within(dialog).getByLabelText('Choose the file'), file())
    expect(await within(dialog).findByRole('button', { name: 'Restore' })).toBeEnabled()
  })
})
