import { useState } from 'react'
import { useRouter } from 'next/router'
import { z } from 'zod'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthPage } from '@/features/auth/auth-pages'
import { AuthButton, AuthShell } from '@/features/auth/auth-shell'
import { useAppStore } from '@/store/app-store'
import { apiRequest } from '@/api/client'
const params = z.object({ challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/), state: z.string().regex(/^[A-Za-z0-9_-]{43}$/), port: z.coerce.number().int().min(1024).max(65535) })
function Connect() {
  const router = useRouter()
  const token = useAppStore(state => state.token)
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  if (!router.isReady) return null
  const input = params.safeParse(router.query)
  if (!input.success) return <AuthShell title="This link doesn’t work"><p className="auth-copy">Start again from the desktop app.</p></AuthShell>
  if (!token) return <AuthPage mode={mode} onModeChange={setMode} />
  const authorize = async () => {
    setBusy(true)
    setError('')
    try {
      const { code } = z.object({ code: z.string() }).parse(await apiRequest('/api/auth/desktop/authorize', { method: 'POST', body: { challenge: input.data.challenge } }))
      const callback = new URL(`http://127.0.0.1:${input.data.port}/callback`)
      callback.searchParams.set('code', code)
      callback.searchParams.set('state', input.data.state)
      window.location.assign(callback.href)
    } catch {
      // Signed out meanwhile: logging in again is the answer, not an error.
      if (useAppStore.getState().token) setError('Couldn’t connect. Try again, or start again from the desktop app.')
      setBusy(false)
    }
  }
  return <AuthShell title="Connect the desktop app">
    <p className="auth-copy">Only continue if you started this in the Wadi desktop app.</p>
    {error && <p role="alert" className="auth-problem">{error}</p>}
    <AuthButton busy={busy} onClick={() => void authorize()}>Connect</AuthButton>
  </AuthShell>
}
export default function DesktopConnect() {
  const [client] = useState(() => new QueryClient())
  return <QueryClientProvider client={client}><Connect /></QueryClientProvider>
}
