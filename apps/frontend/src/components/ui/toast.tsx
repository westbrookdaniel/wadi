import { useEffect, useState } from 'react'
import { Button } from './button'
import { isTextEntry } from '@/components/tv/text-entry'
import { cn } from '@/lib/utils'
import { dismissToast, useToastStore, type ToastItem } from './toast-context'

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const items = useToastStore(state => state.items)
  useEffect(() => {
    const undo = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.shiftKey || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return
      if (event.target instanceof Element && isTextEntry(event.target)) return
      const item = useToastStore.getState().items.findLast(entry => entry.kind && entry.action?.label === 'Undo')
      if (!item) return
      event.preventDefault(); dismissToast(item.id); item.action?.onClick()
    }
    document.addEventListener('keydown', undo)
    return () => {
      document.removeEventListener('keydown', undo)
      // An Undo belongs to the profile it was made in. Failures stay until read.
      useToastStore.setState(state => ({ items: state.items.filter(item => item.tone === 'error').map(item => ({ ...item, action: undefined })) }))
    }
  }, [])
  return <>
    {children}
    <div role="status" className="pointer-events-none fixed right-5 bottom-5 z-[60] grid justify-items-end gap-2 max-[800px]:inset-x-4 max-[800px]:bottom-[calc(84px+env(safe-area-inset-bottom))]">
      {items.map(item => <Toast key={item.id} item={item} />)}
    </div>
  </>
}

function Toast({ item }: { item: ToastItem }) {
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    if (paused) return
    const timer = window.setTimeout(() => dismissToast(item.id), item.tone === 'error' ? 9000 : item.action ? 8000 : 3000)
    return () => window.clearTimeout(timer)
  }, [item, paused])
  return <div role={item.tone === 'error' ? 'alert' : undefined} onPointerEnter={() => setPaused(true)} onPointerLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}
    className="pointer-events-auto flex max-w-sm items-center gap-3 rounded-lg border border-border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-lg">
    <span className={cn('min-w-0 [overflow-wrap:anywhere]', item.tone === 'error' && 'text-destructive')}>{item.title}</span>
    {item.action ? <Button variant="secondary" size="sm" onClick={() => { dismissToast(item.id); item.action?.onClick() }}>{item.action.label}</Button> : null}
  </div>
}
