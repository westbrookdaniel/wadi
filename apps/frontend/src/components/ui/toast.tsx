import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from './button'
import { useSwipeAway } from '@/hooks/use-swipe-away'
import { isTextEntry } from '@/lib/keyboard'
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
    {/* Each message is read by itself. A press on one must not close the dialog behind it, and none may cover a sheet. Saying it is live keeps a sheet from hiding it, and its Undo, from screen readers. */}
    <div role="status" aria-live="polite" aria-atomic="false" data-toasts="" onPointerDown={event => event.stopPropagation()} className="pointer-events-none fixed right-5 bottom-5 z-[60] grid justify-items-end gap-2 max-[800px]:inset-x-4 max-[800px]:justify-items-center max-[800px]:bottom-[calc(84px+env(safe-area-inset-bottom))] [body:has([data-sheet])_&]:top-[calc(1rem+env(safe-area-inset-top))] [body:has([data-sheet])_&]:bottom-auto">
      {items.map(item => <Toast key={item.id} item={item} />)}
    </div>
  </>
}

function Toast({ item }: { item: ToastItem }) {
  const [paused, setPaused] = useState(false)
  const left = useRef(item.tone === 'error' ? 8000 : item.action ? 5000 : 3000)
  useEffect(() => {
    if (paused) return
    const from = Date.now(), timer = window.setTimeout(() => dismissToast(item.id), left.current)
    // Holding it stops the time rather than starting it again, but leaves a moment to act.
    return () => { window.clearTimeout(timer); left.current = Math.max(1000, left.current - (Date.now() - from)) }
  }, [item, paused])
  const swipe = useSwipeAway({
    sideways: true, far: 72,
    // Only a mouse can rest on a message. A tap must not hold it there.
    onHold: (held, pointerType) => setPaused(held || pointerType === 'mouse'),
    onAway: (element, axis, direction) => {
      element.style.transition = 'translate 180ms ease-out, opacity 180ms ease-out'
      element.style.translate = axis === 'x' ? `${direction * 100}vw 0` : '0 100%'
      element.style.opacity = '0'
      window.setTimeout(() => dismissToast(item.id), 180)
    },
  })
  return <div {...swipe} role={item.tone === 'error' ? 'alert' : undefined}
    onPointerEnter={event => { if (event.pointerType === 'mouse') setPaused(true) }} onPointerLeave={() => { swipe.onPointerLeave(); setPaused(false) }}
    onFocus={event => { if (event.target.matches(':focus-visible')) setPaused(true) }} onBlur={() => setPaused(false)}
    className="pointer-events-auto flex max-w-sm touch-none items-center gap-2 rounded-lg border border-border bg-popover py-1.5 pr-1.5 pl-3 text-sm text-popover-foreground shadow-lg transition-[translate,opacity] duration-200 ease-out select-none starting:translate-y-3 starting:opacity-0 motion-reduce:transition-none max-[800px]:w-full max-[800px]:max-w-md">
    <span className={cn('mr-1 min-w-0 flex-1 py-1 [overflow-wrap:anywhere]', item.tone === 'error' && 'text-destructive')}>{item.title}</span>
    {item.action ? <Button variant="secondary" size="sm" onClick={() => { dismissToast(item.id); item.action?.onClick() }}>{item.action.label}</Button> : null}
    <Button variant="ghost" size="icon-sm" aria-label="Dismiss" className="relative text-muted-foreground max-[800px]:before:absolute max-[800px]:before:-inset-x-1 max-[800px]:before:-inset-y-2" onClick={() => dismissToast(item.id)}><X aria-hidden="true" /></Button>
  </div>
}
