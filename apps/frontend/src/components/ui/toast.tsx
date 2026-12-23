import { useMemo, useRef, useState } from 'react'
import { Button } from './button'
import { ToastContext, type ToastInput } from './toast-context'

type ToastItem = ToastInput & { id: number }

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const nextId = useRef(0)
  const remove = (id: number) => setItems(current => current.filter(item => item.id !== id))
  const value = useMemo(
    () => ({
      toast: (input: ToastInput) => {
        const id = nextId.current++
        setItems(current => [...current, { ...input, id }])
        window.setTimeout(() => remove(id), input.action ? 8000 : 3000)
      },
    }),
    [],
  )

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div role="status" className="pointer-events-none fixed right-5 bottom-5 z-[60] max-[800px]:inset-x-4 max-[800px]:bottom-[84px] grid justify-items-end gap-2">
        {items.map(item => (
          <div key={item.id} className="pointer-events-auto flex max-w-sm items-center gap-3 rounded-lg border border-border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-lg">
            <span className="min-w-0 [overflow-wrap:anywhere]">{item.title}</span>
            {item.action ? <Button variant="secondary" size="sm" onClick={() => { remove(item.id); item.action?.onClick() }}>{item.action.label}</Button> : null}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
