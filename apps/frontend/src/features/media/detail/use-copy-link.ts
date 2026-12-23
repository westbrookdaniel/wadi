import { useEffect, useRef, useState } from 'react'
import { desktopBridge } from '@/lib/desktop'

/** Copies a source's link. `fallback` means it has to be shown for copying by hand. */
export function useCopyLink(url?: string | null) {
  const [state, setState] = useState<{ url?: string | null; status: 'idle' | 'copying' | 'copied' | 'fallback' }>({ url, status: 'idle' })
  const alive = useRef(true)
  const attempt = useRef(0)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  return {
    // What happened to another link says nothing about this one.
    status: state.url === url ? state.status : 'idle',
    reset: () => setState({ url, status: 'idle' }),
    copy: async () => {
      if (!url) return
      const request = ++attempt.current
      const report = (status: 'copied' | 'fallback') => { if (alive.current && request === attempt.current) setState({ url, status }) }
      setState({ url, status: 'copying' })
      try {
        const desktop = desktopBridge()
        if (desktop) {
          if (!desktop.copyStreamLink) throw new Error('Desktop copy unavailable')
          await desktop.copyStreamLink(url)
        } else await navigator.clipboard.writeText(url)
        report('copied')
      } catch { report('fallback') }
    },
  }
}
