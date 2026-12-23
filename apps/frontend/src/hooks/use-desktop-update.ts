import { useCallback, useEffect, useState } from 'react'
import { desktopBridge, type DesktopUpdate } from '@/lib/desktop'

export function useDesktopUpdate() {
  const [state, setState] = useState<DesktopUpdate>({ kind: 'idle' })
  const [busy, setBusy] = useState(false)
  // Idle also means "never looked", so only a check that ran may say the app is up to date.
  const [checked, setChecked] = useState(false)
  useEffect(() => {
    const bridge = desktopBridge()
    if (!bridge) return
    let alive = true, received = false
    const unsubscribe = bridge.onUpdate(next => { received = true; if (!alive) return; setState(next); if (next.kind === 'checking') setChecked(true) })
    void bridge.updateState().then(next => { if (alive && !received) setState(next) }).catch(() => {})
    return () => { alive = false; unsubscribe() }
  }, [])
  const run = useCallback(async (action: 'download' | 'check') => {
    const bridge = desktopBridge()
    if (!bridge) return
    setBusy(true)
    try { if (action === 'download') await bridge.downloadUpdate(); else await bridge.checkUpdates() }
    catch { setState({ kind: 'error', message: 'Could not update Wadi. Please try again.' }) }
    finally { setBusy(false) }
  }, [])
  return { state, busy, checked: checked && state.kind === 'idle', run }
}
