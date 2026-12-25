import { AppKeyboardShortcuts } from '@/components/app-keyboard-shortcuts'
import '@fontsource-variable/geist/index.css'
import { useAppStore } from '@/store/app-store'
import { StrictMode, useEffect, useMemo } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { CatchBoundary, RouterContextProvider, RouterProvider } from '@tanstack/react-router'
import { preloadPages, router } from './router'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ToastProvider } from '@/components/ui/toast'
import { DialogManagerProvider } from '@/components/dialogs'
import { CrashedApp } from '@/features/app-shell/crashed-page'
import { keepLastVisit } from '@/api/last-visit'
import { openScope } from '@/api/query-scope'

/** The router looks after the pages. This is for a crash in what is around them, such as a dialog. */
const AroundPages = (props: { reset: () => void }) => <RouterContextProvider router={router}><CrashedApp {...props} /></RouterContextProvider>

export default function WadiApp() {
  const profileId = useAppStore(state => state.activeProfileId)
  const revision = useAppStore(state => state.authRevision)
  const scope = JSON.stringify([revision, profileId])
  const { client: queryClient, restoredFrom } = useMemo(() => openScope(revision, profileId), [revision, profileId])
  useEffect(() => keepLastVisit(queryClient, restoredFrom), [queryClient, restoredFrom])
  useEffect(() => () => { void queryClient.cancelQueries(); queryClient.clear() }, [queryClient])
  const signedIn = useAppStore(state => Boolean(state.token))
  useEffect(() => {
    if (!signedIn) return
    // Fetch the other pages as soon as this one is drawn. Safari has no idle callback.
    if (!('requestIdleCallback' in window)) { const timer = setTimeout(() => void preloadPages(), 200); return () => clearTimeout(timer) }
    const idle = requestIdleCallback(() => void preloadPages())
    return () => cancelIdleCallback(idle)
  }, [signedIn])
  return (
  <StrictMode>
    <QueryClientProvider key={scope} client={queryClient}>
      <TooltipProvider>
        <ToastProvider>
          <CatchBoundary getResetKey={() => scope} errorComponent={AroundPages}>
            <DialogManagerProvider>
              <AppKeyboardShortcuts /><RouterProvider router={router} />
            </DialogManagerProvider>
          </CatchBoundary>
        </ToastProvider>
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>
) }
