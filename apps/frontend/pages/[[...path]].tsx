import { useSyncExternalStore } from 'react'
import { BootShell } from '@/features/app-shell/boot-shell'
import WadiApp from '../src/wadi-app'

const subscribe = () => () => {}
export default function Page() {
  // The app reads this device's storage, so it starts in the browser. The prerendered page holds the frame.
  const inBrowser = useSyncExternalStore(subscribe, () => true, () => false)
  return inBrowser ? <WadiApp /> : <BootShell />
}
