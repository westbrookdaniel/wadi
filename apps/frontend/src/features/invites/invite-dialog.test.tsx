import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Invite, User } from '@/api/types'
import { useDeviceStore } from '@/store/device-store'
import { InviteButton } from './invite-button'
import { inviteDetails, inviteTitle, linkSummary, parseEntries } from './invite-text'

const { request } = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('@/api/client', () => ({ apiRequest: request, ApiError: class ApiError extends Error {} }))

const invite = (value: Partial<Invite> = {}): Invite => ({ id: 'one', url: 'https://watchwadi.com/invite/K7QF-2M9X-AB3D-H4TN', allowed: null, max_joins: 1, joined: 0, status: 'active', created_at: '2026-12-23T00:00:00Z', expires_at: new Date(Date.now() + 7 * 86400000 - 1000).toISOString(), ...value })
let items: Invite[], user: Partial<User>, writeText: ReturnType<typeof vi.fn>
beforeEach(() => {
  items = []; user = { id: 'owner', email: 'sam@example.com', role: 'admin' }
  request.mockReset().mockImplementation(async (path: string, options: { method?: string; body?: Partial<Invite> } = {}) => {
    if (path === '/api/auth/me') return user
    if (options.method === 'POST') return invite({ id: 'new', allowed: options.body?.allowed ?? null, max_joins: options.body?.max_joins ?? null })
    if (options.method === 'DELETE') return null
    return { items }
  })
})
afterEach(() => { cleanup(); useDeviceStore.setState({ tvMode: false }) })
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><InviteButton /></QueryClientProvider>)
async function open() {
  const actions = userEvent.setup()
  writeText = vi.spyOn(navigator.clipboard, 'writeText') as never
  show()
  await actions.click(await screen.findByRole('button', { name: 'Invite someone' }))
  return actions
}
const sent = () => request.mock.calls.find(([, options]) => options?.method === 'POST')?.[1].body

it('is offered only to an admin, and not on a TV', async () => {
  user = { ...user, role: 'member' }
  show(); await waitFor(() => expect(request).toHaveBeenCalled())
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
  cleanup(); user = { ...user, role: 'admin' }; useDeviceStore.setState({ tvMode: true })
  show(); await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
})

it('makes a link for one person for 7 days, copies it and returns focus', async () => {
  const actions = await open()
  expect(await screen.findByRole('radio', { name: 'Anyone with the link' })).toBeChecked()
  await actions.click(screen.getByRole('button', { name: 'Create link' }))
  expect(await screen.findByRole('dialog', { name: 'Your link is ready' })).toHaveTextContent('watchwadi.com/invite/K7QF-2M9X-AB3D-H4TN')
  expect(sent()).toEqual({ allowed: null, max_joins: 1, expires_in_days: 7 })
  expect(screen.getByText(/^1 person can join\. Stops working on /)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Copy' })).toHaveFocus()
  await actions.keyboard('{Enter}')
  expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument()
  expect(writeText).toHaveBeenCalledWith('https://watchwadi.com/invite/K7QF-2M9X-AB3D-H4TN')
  await actions.click(screen.getByRole('button', { name: 'Done' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Invite someone' })).toHaveFocus())
})

it('takes typed and pasted emails and domains, with no limit by default', async () => {
  const actions = await open()
  await actions.click(await screen.findByRole('radio', { name: 'Certain people' }))
  expect(screen.getByRole('combobox', { name: 'How many can join' })).toHaveValue('none')
  const box = screen.getByRole('textbox', { name: 'Emails and domains' }), create = screen.getByRole('button', { name: 'Create link' })
  await actions.click(create)
  expect(box).toHaveAccessibleDescription('Add an email or @domain first.'); expect(box).toHaveFocus()
  await actions.type(box, 'Priya@Example.com{Enter}priya@example.com,')
  await actions.paste('Lee Ng <lee@example.com>, "Ng, Kim" <kim@example.com>\n@Example.org; oops')
  const chips = () => within(screen.getByRole('list')).getAllByRole('listitem').map(chip => chip.textContent)
  expect(chips()).toEqual(['priya@example.com', 'lee@example.com', 'kim@example.com', '@example.org'])
  expect(box).toHaveValue('oops'); expect(box).toHaveAccessibleDescription('“oops” isn’t an email or @domain.')
  await actions.click(create); expect(sent()).toBeUndefined()
  await actions.clear(box)
  await actions.click(screen.getByRole('button', { name: 'Remove kim@example.com' })); expect(box).toHaveFocus()
  await actions.keyboard('{Backspace}'); expect(chips()).toEqual(['priya@example.com', 'lee@example.com'])
  await actions.type(box, '@example.net')
  await actions.selectOptions(screen.getByRole('combobox', { name: 'Link stops working' }), 'Never')
  await actions.click(create)
  await screen.findByRole('dialog', { name: 'Your link is ready' })
  expect(sent()).toEqual({ allowed: ['priya@example.com', 'lee@example.com', '@example.net'], max_joins: null, expires_in_days: null })
})

it('takes any other number of people', async () => {
  const actions = await open()
  await actions.selectOptions(await screen.findByRole('combobox', { name: 'How many can join' }), 'Other…')
  const amount = screen.getByRole('textbox', { name: 'Number of people' })
  expect(amount).toHaveFocus()
  for (const wrong of ['', '0', '1.5', 'ten']) {
    await actions.clear(amount); if (wrong) await actions.type(amount, wrong)
    await actions.click(screen.getByRole('button', { name: 'Create link' }))
    expect(amount).toHaveAccessibleDescription('Enter a whole number from 1 to 10000.')
  }
  expect(sent()).toBeUndefined()
  await actions.clear(amount); await actions.type(amount, '40{Enter}')
  await screen.findByRole('dialog', { name: 'Your link is ready' })
  expect(sent()).toMatchObject({ max_joins: 40 })
})

it('lists invites, copies one again and turns it off', async () => {
  items = [invite({ allowed: ['priya@example.com', '@example.org'], max_joins: null, joined: 1 }), invite({ id: 'two', status: 'used_up', joined: 1 })]
  const actions = await open()
  expect(await screen.findByRole('dialog', { name: 'Invites' })).toHaveTextContent('priya@example.com and 1 more1 joined, ends in 7 days')
  expect(screen.getAllByRole('button', { name: /^Copy link/ })).toHaveLength(1)
  writeText.mockRejectedValueOnce(new Error('denied'))
  await actions.click(screen.getByRole('button', { name: 'Copy link: priya@example.com and 1 more' }))
  expect(await screen.findByText(/Couldn’t copy/)).toHaveTextContent('watchwadi.com/invite/K7QF-2M9X-AB3D-H4TN')
  await actions.click(screen.getByRole('button', { name: 'Options: priya@example.com and 1 more' }))
  await actions.click(await screen.findByRole('menuitem', { name: 'Turn off' }))
  expect(await screen.findByText('Link turned off.')).toBeInTheDocument()
  expect(request).toHaveBeenCalledWith('/api/admin/invites/one', { method: 'DELETE' })
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  await actions.click(screen.getByRole('button', { name: 'Options: Anyone with the link' }))
  await actions.click(await screen.findByRole('menuitem', { name: 'Remove' }))
  expect(await screen.findByRole('dialog', { name: 'Invite someone' })).toBeInTheDocument()
})

it('reports a failure to load and tries again', async () => {
  request.mockImplementation(async (path: string) => { if (path === '/api/auth/me') return user; throw new Error('Try later.') })
  const actions = await open()
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your invites. Try later.')
  request.mockResolvedValue({ items: [invite()] })
  await actions.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('button', { name: 'New invite' })).toBeInTheDocument()
})

it('describes each invite in words', () => {
  const now = Date.now(), later = (hours: number) => new Date(now + hours * 3600000).toISOString()
  expect(inviteTitle(invite({ allowed: ['@example.org'] }))).toBe('Anyone at @example.org')
  expect(inviteDetails(invite({ max_joins: 5, joined: 2, expires_at: later(60) }), now)).toBe('2 of 5 joined, ends in 3 days')
  expect(inviteDetails(invite({ max_joins: null, joined: 8, expires_at: null }), now)).toBe('8 joined, no limit')
  expect(inviteDetails(invite({ expires_at: null }), now)).toBe('0 of 1 joined, no end date')
  expect(inviteDetails(invite({ expires_at: later(24) }), now)).toBe('0 of 1 joined, ends in 24 hours')
  expect(inviteDetails(invite({ expires_at: later(.5) }), now)).toBe('0 of 1 joined, ends in 1 hour')
  expect(inviteDetails(invite({ status: 'used_up' }))).toBe('Used up')
  expect(inviteDetails(invite({ status: 'ended', joined: 3 }))).toBe('Ended, 3 joined')
  expect(linkSummary(invite({ max_joins: null, expires_at: null }))).toBe('No limit on how many can join. Works until you turn it off.')
  expect(parseEntries('example.org a@b')).toEqual({ found: [], rest: 'example.org a@b' })
})

it('pastes over the selected text, so a corrected email replaces the wrong one', async () => {
  const actions = await open()
  await actions.click(screen.getByRole('radio', { name: 'Certain people' }))
  const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Emails and domains' })
  await actions.type(box, 'priya')
  box.select(); await actions.paste('sam@example.com')
  expect(within(screen.getByRole('list', { name: 'Who can join' })).getAllByRole('listitem').map(item => item.textContent)).toEqual(['sam@example.com'])
  await actions.type(box, '@example.org'); box.setSelectionRange(0, 0); await actions.paste('lee')
  expect(screen.getByText('lee@example.org')).toBeInTheDocument()
})
it('reads a long pasted list without freezing the page', () => {
  const people = Array.from({ length: 5000 }, (_, index) => `person${index}@example.com`), started = performance.now()
  expect(parseEntries(people.join(' ')).found).toHaveLength(5000)
  expect(performance.now() - started).toBeLessThan(2500)
  expect(parseEntries('Priya Shah <priya@example.com> "Lee, Sam" <sam@example.com>')).toEqual({ found: ['priya@example.com', 'sam@example.com'], rest: '' })
})
