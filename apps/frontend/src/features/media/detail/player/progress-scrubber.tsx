import { useRef } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { cn } from '@/lib/utils'

export function ProgressScrubber({
  label,
  value,
  max,
  disabled,
  compact = false,
  onChange,
  onDrag,
}: {
  label: string
  value: number
  max: number
  disabled: boolean
  compact?: boolean
  onChange: (value: number) => void
  /** Gets the value while it is dragged, then null. `onChange` waits for the release. */
  onDrag?: (value: number | null) => void
}) {
  const progress = max > 0 ? Math.max(0, Math.min(value / max, 1)) : 0

  /** The pointer that is dragging. Others wait until it lets go. */
  const held = useRef<number | null>(null)

  const commitPointer = (event: ReactPointerEvent<HTMLDivElement>, commit: (value: number) => void) => {
    if (disabled || max <= 0) {
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    const nextProgress = Math.max(0, Math.min((event.clientX - rect.left) / rect.width, 1))
    commit(nextProgress * max)
  }
  const release = () => {
    held.current = null
    onDrag?.(null)
  }

  return (
    <div
      className={cn(
        'relative h-5 cursor-pointer touch-none content-center rounded-full',
        compact ? 'w-[120px] @max-[760px]:hidden' : 'w-full',
        disabled && 'cursor-default opacity-50',
      )}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(value)}
      aria-disabled={disabled}
      onPointerDown={(event) => {
        if (disabled || event.button !== 0 || held.current !== null) {
          return
        }
        event.currentTarget.setPointerCapture(event.pointerId)
        held.current = event.pointerId
        commitPointer(event, onDrag ?? onChange)
      }}
      onPointerMove={(event) => {
        if (event.pointerId !== held.current) {
          return
        }
        // A menu that opens over the window can keep the release to itself.
        if (event.buttons & 1) {
          commitPointer(event, onDrag ?? onChange)
        } else {
          release()
        }
      }}
      onPointerUp={(event) => {
        if (event.pointerId !== held.current) {
          return
        }
        if (onDrag) {
          commitPointer(event, onChange)
        }
        release()
      }}
      onPointerCancel={(event) => {
        if (event.pointerId === held.current) {
          release()
        }
      }}
      onKeyDown={(event) => {
        if (disabled) {
          return
        }
        const step = compact ? 0.05 : 5
        if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
          onChange(Math.max(value - step, 0))
        } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
          onChange(Math.min(value + step, max))
        } else if (event.key === 'Home') {
          onChange(0)
        } else if (event.key === 'End') {
          onChange(max)
        } else {
          return
        }
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      <span className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-white/24" />
      <span
        className="absolute top-1/2 left-0 h-1.5 -translate-y-1/2 rounded-full bg-white"
        style={{ width: `${progress * 100}%` }}
      />
    </div>
  )
}
