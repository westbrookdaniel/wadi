import '@fontsource-variable/geist/index.css'
import { useEffect, useRef, type ReactNode } from 'react'
import { LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { desktopBridge } from '@/lib/desktop'

/** The one column every page outside the app shares. `legal` puts the terms at the bottom edge. */
export function AuthShell({ title, legal, children }: { title: string; legal?: 'links' | 'agree'; children?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  // A step whose button or field is gone leaves the focus nowhere. The new title takes it, so it is read out. A form then moves it on to a field.
  useEffect(() => { if (title && document.activeElement === document.body) heading.current?.focus({ preventScroll: true }) }, [title])
  return <main className="auth-screen dark">
    <div className="auth-column">
      <svg role="img" aria-label="Wadi" viewBox="8 12 48 40" className="auth-mark"><path d="M13 17 23 46 32 29 41 46 51 17" fill="none" stroke="#eabf48" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <h1 key={title} ref={heading} tabIndex={-1}>{title}</h1>
      {children}
    </div>
    {legal ? <footer className="auth-legal"><span data-agree={legal === 'agree' || undefined}>{legal === 'agree' ? 'By signing up, you agree to the ' : ''}<LegalLink path="/terms">Terms</LegalLink></span><LegalLink path="/privacy">Privacy</LegalLink></footer> : null}
  </main>
}

function LegalLink({ path, children }: { path: '/terms' | '/privacy'; children: string }) {
  return <a href={path} onClick={event => { const desktop = desktopBridge(); if (desktop) { event.preventDefault(); void desktop.openPage(path) } }}>{children}</a>
}

/** Keeps its label, width and focus while it works. */
export function AuthButton({ busy = false, onClick, children, ...props }: React.ComponentProps<typeof Button> & { busy?: boolean }) {
  return <Button {...props} className="auth-button" aria-disabled={busy || undefined} onClick={event => { if (!busy) onClick?.(event) }}>
    {busy ? <>{children}<LoaderCircle className="auth-spinner" aria-hidden="true" /></> : children}
  </Button>
}
