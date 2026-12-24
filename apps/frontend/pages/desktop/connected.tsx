import { AuthButton, AuthShell } from '@/features/auth/auth-shell'
export default function Connected() {
  return <AuthShell title="You’re connected">
    <p className="auth-copy">Return to the desktop app.</p>
    <AuthButton asChild><a href="/home">Continue on the web</a></AuthButton>
  </AuthShell>
}
