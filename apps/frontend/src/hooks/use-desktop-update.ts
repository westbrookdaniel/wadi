import { useCallback, useEffect, useState } from 'react'
import { desktopBridge, type DesktopUpdate } from '@/lib/desktop'

export function useDesktopUpdate() {
  const [state, setState] = useState<DesktopUpdate>({ kind: 'idle' })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const bridge = desktopBridge()
    if (!bridge) return
    let alive = true, received = false
    const unsubscribe = bridge.onUpdate(next => { received = true; if (alive) setState(next) })
    void bridge.updateState().then(next => { if (alive && !received) setState(next) }).catch(() => {})
    return () => { alive = false; unsubscribe() }
  }, [])
  const run = useCallback(async (action: 'checkUpdates' | 'downloadUpdate' | 'restartToUpdate') => {
    const bridge = desktopBridge()
    if (!bridge) return
    setBusy(true)
    try { await bridge[action]() }
    catch { setState({ kind: 'error', message: 'Could not update Wadi. Please try again.' }) }
    finally { setBusy(false) }
  }, [])
  /** The one thing left for a person to do, when there is one. */
  const offer = state.kind === 'ready' ? { label: 'Restart to update', version: state.version, accept: () => void run('restartToUpdate') }
    : state.kind === 'available' ? { label: 'Download update', version: state.version, accept: () => void run('downloadUpdate') } : null
  return { state, busy, offer, check: () => void run('checkUpdates') }
}
