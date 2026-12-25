import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/app-store'
import OAuthAuthorize from '../../../pages/oauth/authorize'

const router = vi.hoisted(() => ({ isReady: true, query: { client_id: 'example' } }))
vi.mock('next/router', () => ({ useRouter: () => router }))
afterEach(() => { vi.unstubAllGlobals(); useAppStore.getState().setToken(null) })

it('names the account it goes on with when another tab has signed in since', async () => {
  useAppStore.getState().setToken('old-session')
  vi.stubGlobal('fetch', vi.fn(async (path: string, { headers }: { headers: Headers }) => {
    const old = headers.get('Authorization') === 'Bearer old-session', who = old ? 'old' : 'new'
    if (path === '/api/account/oauth/authorize' && old) return new Response('{}', { status: 401 })
    return Response.json(path === '/api/oauth/request' ? { client_name: 'Example', redirect_uri: 'https://app.example/back', scope: '' } : path === '/api/profiles' ? { items: [{ id: who, name: `Profile ${who}` }] } : { email: `${who}@example.test` })
  }))
  render(<OAuthAuthorize />)
  expect(await screen.findByText('Signed in as old@example.test')).toBeInTheDocument()
  localStorage.setItem('wadi.auth.token', 'new-session')
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(await screen.findByText('Signed in as new@example.test')).toBeInTheDocument()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Allow access' })).toBeDisabled())
})
