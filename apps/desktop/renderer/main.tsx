import { router } from '../../frontend/src/router'
import { createRoot } from 'react-dom/client'
import { LookSync } from '../../frontend/src/components/look-sync'
import { Controller } from '../../frontend/src/features/controller'
import WadiApp from '../../frontend/src/wadi-app'
import '../../frontend/src/index.css'
import { useAppStore } from '../../frontend/src/store/app-store'
document.documentElement.classList.add('desktop-app')
window.wadiDesktop?.onOpenSettings(() => { void router.navigate({ to: '/settings' }) })
const connected = await window.wadiDesktop?.session()
if (connected) useAppStore.getState().setToken('desktop-session')
const root = document.getElementById('root')
if (!root) throw new Error('Missing app root')
createRoot(root).render(<><LookSync /><div className="desktop-drag-region" aria-hidden="true" /><WadiApp /><Controller /></>)
