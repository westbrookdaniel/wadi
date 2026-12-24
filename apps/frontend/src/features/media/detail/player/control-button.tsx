import type { ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { TooltipButton } from './tooltip-button'

/** A round button over the video, named by its tooltip. */
export function ControlButton({ label, className, ...props }: ComponentProps<typeof Button> & { label: string }) {
  return <TooltipButton label={label}>
    <Button variant="ghost" size="icon-sm" type="button" aria-label={label} className={cn('rounded-full text-white hover:bg-white/14 focus-visible:ring-white/30', className)} {...props} />
  </TooltipButton>
}
