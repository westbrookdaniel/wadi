import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { apiRequest } from '@/api/client'
import { createSettingsApi } from '../../../../../scripts/browser-qa/settings-api.mjs'
import { ConnectedApps } from './connected-apps'

vi.mock('@/api/client', () => ({ apiRequest: vi.fn() }))
afterEach(() => vi.resetAllMocks())
function setup(scene = 'settings') {
  const api = createSettingsApi(scene), client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.mocked(apiRequest).mockImplementation(async (path, options) => api.handle({ path, method: options?.method, body: options?.body ?? undefined, profileId: undefined })!.body as never)
  render(<QueryClientProvider client={client}><ConnectedApps /></QueryClientProvider>)
  return client
}

it('requires an explicit profile, creates scoped keys and forgets the one-time secret', async () => {
  const user = userEvent.setup(), client = setup()
  await user.click(await screen.findByRole('button', { name: 'Connect' }))
  expect(screen.getByLabelText('MCP server URL')).toHaveValue('https://wadi.example.test/api/mcp')
  expect(screen.getByLabelText('REST API URL')).toHaveValue('https://wadi.example.test/api/v1')
  expect(screen.getByRole('link', { name: /API documentation/ })).toHaveAttribute('href', expect.stringContaining('docs/integrations.md'))
  await screen.findByRole('option', { name: 'Ash' })
  await user.type(screen.getByLabelText('Key name'), 'My automation')
  expect(screen.getByRole('button', { name: 'Create key' })).toBeDisabled()
  expect(screen.getByRole('switch', { name: 'Let it make changes' })).not.toBeChecked()
  await user.selectOptions(screen.getByRole('combobox', { name: 'API key profile' }), 'qa-second')
  await user.click(screen.getByRole('switch', { name: 'Let it make changes' }))
  await user.selectOptions(screen.getByRole('combobox', { name: 'API key expiry' }), '30')
  await user.click(screen.getByRole('button', { name: 'Create key' }))
  expect(await screen.findByRole('textbox', { name: 'New API key' })).toHaveValue('synthetic-one-time-key')
  // It is never shown again, so nothing but its own buttons closes it.
  await user.keyboard('{Escape}'); fireEvent.pointerDown(document.querySelector('[data-slot="dialog-overlay"]')!)
  expect(screen.getByRole('textbox', { name: 'New API key' })).toBeInTheDocument()
  expect(apiRequest).toHaveBeenCalledWith('/api/account/integrations', { method: 'POST', body: { name: 'My automation', profile_id: 'qa-second', scope: 'library:read library:write', expires_in_days: 30 } })
  await user.click(screen.getByRole('button', { name: 'Done' }))
  expect(screen.queryByRole('textbox', { name: 'New API key' })).toBeNull()
  expect(JSON.stringify(client.getQueryCache().getAll().map(query => query.state.data))).not.toContain('synthetic-one-time-key')
  expect(client.getMutationCache().getAll()).toHaveLength(0)
  expect(await screen.findByText('My automation')).toBeInTheDocument()
})

it('describes access, use and expiry in words', async () => {
  setup('crowded')
  const row = async (name: string) => (await screen.findByText(name)).closest('li')!
  expect(await row('Desk helper')).toHaveTextContent(/App for Robin’s lists, read only\. Used today\. Ends \d+|App for Robin’s lists, read only\. Used today\. Ends \w+ \d+/)
  expect(await row('Backup script')).toHaveTextContent(/API key for Robin’s lists, can make changes\. Not used yet\./)
  expect(await row('an-extremely-long-key-name-without-any-spaces-that-somebody-pasted-from-elsewhere')).toHaveTextContent(/Ended/)
})

it('requires confirmation to remove access and keeps errors visible', async () => {
  const user = userEvent.setup(); setup()
  await user.click(await screen.findByRole('button', { name: 'Remove Desk helper' }))
  expect(apiRequest).not.toHaveBeenCalledWith('/api/account/integrations/app-1', expect.anything())
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  vi.mocked(apiRequest).mockRejectedValueOnce(new Error('Could not revoke'))
  await user.click(screen.getByRole('button', { name: 'Remove Desk helper' }))
  await user.click(screen.getByRole('button', { name: 'Remove access' }))
  expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('Could not revoke')
  await user.click(screen.getByRole('button', { name: 'Remove access' }))
  await waitFor(() => expect(screen.queryByText('Desk helper')).toBeNull())
})
