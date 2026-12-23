import type { PointerEvent as ReactPointerEvent } from 'react'
import { cn } from '@/lib/utils'

export function ProgressScrubber({
  label,
  value,
  max,
  disabled,
  compact = false,
  onChange,
}: {
  label: string
  value: number
  max: number
  disabled: boolean
  compact?: boolean
  onChange: (value: number) => void
}) {
  const progress = max > 0 ? Math.max(0, Math.min(value / max, 1)) : 0

  const commitPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || max <= 0) {
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    const nextProgress = Math.max(0, Math.min((event.clientX - rect.left) / rect.width, 1))
    onChange(nextProgress * max)
  }

  return (
    <div
      className={cn(
        'relative h-5 cursor-pointer touch-none content-center rounded-full',
        compact ? 'w-[120px] @max-[580px]:hidden' : 'w-full',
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
        if (disabled) {
          return
        }
        event.currentTarget.setPointerCapture(event.pointerId)
        commitPointer(event)
      }}
      onPointerMove={(event) => {
        if (event.buttons !== 1) {
          return
        }
        commitPointer(event)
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
