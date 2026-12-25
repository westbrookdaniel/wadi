/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'

import type { AddonRecord } from '@/api/types'
import { toast } from '@/components/ui/toast-context'

import { DiscardDialog } from './discard-dialog'

// This is around every page, so the dialogs and what their forms need are loaded apart from it.
// Not with `lazy`: React shows that late the first time, even when it has already been fetched.
let DialogHost: typeof import('./dialogs').DialogHost | undefined
export async function preloadDialogs() {
  DialogHost ??= (await import('./dialogs')).DialogHost
}

export type DialogKey = 'watchlistCreate' | 'watchlistSettings' | 'addonConfigure'

export type DialogParamsMap = {
  watchlistCreate: { initialName?: string; title?: string }
  watchlistSettings: { listId: string; currentName: string; canDelete: boolean; /** How many titles go with it, if that is known. */ titles?: number }
  addonConfigure: { addon: AddonRecord }
}

export type DialogResultMap = {
  watchlistCreate: { action: 'confirm'; name: string } | { action: 'cancel' }
  watchlistSettings: { action: 'save'; name: string } | { action: 'delete' } | { action: 'cancel' }
  addonConfigure: { action: 'save'; config: Record<string, unknown> } | { action: 'cancel' }
}

type DialogContextValue = {
  openDialog: <K extends DialogKey>(key: K, params: DialogParamsMap[K]) => Promise<DialogResultMap[K]>
}

export type ActiveDialogItem = {
  id: number
  key: DialogKey
  params: DialogParamsMap[DialogKey]
  resolve: (result: DialogResultMap[DialogKey]) => void
}

type DialogState = {
  active: ActiveDialogItem | null
  queue: ActiveDialogItem[]
}

const DialogManagerContext = createContext<DialogContextValue | null>(null)

export function DialogManagerProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<DialogState>({ active: null, queue: [] })
  const stateRef = useRef<DialogState>({ active: null, queue: [] })
  const idRef = useRef(1)

  const applyState = useCallback((nextState: DialogState) => {
    stateRef.current = nextState
    setState(nextState)
  }, [])

  const resolveActive = useCallback((result: DialogResultMap[DialogKey]) => {
    const current = stateRef.current.active
    if (!current) {
      return
    }
    current.resolve(result)
    const [nextActive, ...restQueue] = stateRef.current.queue
    applyState({
      active: nextActive ?? null,
      queue: restQueue,
    })
  }, [applyState])

  const openDialog = useCallback(
    async <K extends DialogKey>(key: K, params: DialogParamsMap[K]) => {
      if (!DialogHost) {
        try {
          await preloadDialogs()
        } catch {
          toast({ title: 'Couldn’t open this. Reload Wadi and try again.', tone: 'error' })
          return cancelResult(key)
        }
      }
      return new Promise<DialogResultMap[K]>((resolve) => {
        const item: ActiveDialogItem = {
          id: idRef.current,
          key,
          params: params as DialogParamsMap[DialogKey],
          resolve: resolve as (value: DialogResultMap[DialogKey]) => void,
        }
        idRef.current += 1

        const current = stateRef.current
        if (current.active) {
          applyState({
            active: current.active,
            queue: [...current.queue, item],
          })
          return
        }

        applyState({
          active: item,
          queue: current.queue,
        })
      })
    },
    [applyState],
  )

  useEffect(() => {
    return () => {
      const current = stateRef.current
      if (current.active) {
        current.active.resolve(cancelResult(current.active.key))
      }
      current.queue.forEach((item) => {
        item.resolve(cancelResult(item.key))
      })
    }
  }, [])

  return (
    <DialogManagerContext.Provider value={{ openDialog }}>
      {children}
      {state.active && DialogHost ? (
        <DialogHost
          key={state.active.id}
          dialog={state.active}
          onResolve={resolveActive}
        />
      ) : null}
      <DiscardDialog />
    </DialogManagerContext.Provider>
  )
}

export function useDialogManager() {
  const context = useContext(DialogManagerContext)
  if (!context) {
    throw new Error('useDialogManager must be used within DialogManagerProvider')
  }
  return context
}

function cancelResult<K extends DialogKey>(key: K): DialogResultMap[K] {
  if (key === 'watchlistCreate') {
    return { action: 'cancel' } as DialogResultMap[K]
  }
  if (key === 'watchlistSettings') {
    return { action: 'cancel' } as DialogResultMap[K]
  }
  return { action: 'cancel' } as DialogResultMap[K]
}
