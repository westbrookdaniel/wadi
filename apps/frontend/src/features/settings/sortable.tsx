import type { ReactNode } from 'react'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react'
import { pageZoom } from '@/lib/look'
import { cn } from '@/lib/utils'
import type { MenuOption } from './options-menu'

/** A list reordered by dragging, by keyboard on the handle, or with the move buttons. */
export function SortableList({ ids, label, onReorder, children }: { ids: string[]; label: string; onReorder: (ids: string[]) => void; children: ReactNode }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  return <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
    const from = ids.indexOf(String(active.id)), to = over ? ids.indexOf(String(over.id)) : -1
    if (from >= 0 && to >= 0 && from !== to) onReorder(arrayMove(ids, from, to))
  }}><SortableContext items={ids} strategy={verticalListSortingStrategy}><ul aria-label={label} className="m-0 grid min-w-0 grid-cols-[minmax(0,1fr)] list-none p-0">{children}</ul></SortableContext></DndContext>
}

export function SortableRow({ id, title, disabled, fixed, className, children }: { id: string; title: string; disabled?: boolean; /** Has no place to move to. */ fixed?: boolean; className?: string; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: disabled || fixed })
  return <li ref={setNodeRef} style={{ transform: transform ? CSS.Translate.toString({ ...transform, x: transform.x / pageZoom(), y: transform.y / pageZoom() }) : undefined, transition }} className={cn('settings-row flex-nowrap! gap-x-3!', isDragging && 'relative z-10 rounded-xl border-transparent bg-popover shadow-xl', className)}>
    {fixed ? <span className="w-7 shrink-0" />
      : <button type="button" {...attributes} {...listeners} aria-label={`Reorder ${title}`} disabled={disabled} className="-ml-2 grid h-10 w-9 shrink-0 cursor-grab touch-none place-items-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-30"><GripVertical className="size-4" aria-hidden="true" /></button>}
    {children}
  </li>
}

// eslint-disable-next-line react-refresh/only-export-components
export function moveOptions(id: string, ids: string[], onReorder: (ids: string[]) => void): MenuOption[] {
  const index = ids.indexOf(id)
  return [
    { label: 'Move up', icon: ArrowUp, disabled: index <= 0, onSelect: () => onReorder(arrayMove(ids, index, index - 1)) },
    { label: 'Move down', icon: ArrowDown, disabled: index < 0 || index === ids.length - 1, onSelect: () => onReorder(arrayMove(ids, index, index + 1)) },
  ]
}
