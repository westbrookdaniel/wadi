import { Check, Timer } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { TooltipButton } from './tooltip-button'

const usual = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]
const label = (speed: number) => `${Math.round(speed * 100) / 100}×`

export function SpeedMenu({ speed, onChange, open, onOpenChange }: { speed: number; onChange: (speed: number) => void; open: boolean; onOpenChange: (open: boolean) => void }) {
  // A speed set elsewhere can be in between.
  const speeds = usual.includes(speed) ? usual : [...usual, speed].sort((a, b) => a - b)
  return <DropdownMenu.Root modal={false} open={open} onOpenChange={onOpenChange}>
    <TooltipButton label="Playback speed">
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" size="sm" type="button" aria-label={`Playback speed, ${label(speed)}`} className="h-8 rounded-full text-white hover:bg-white/14 focus-visible:ring-white/30 aria-expanded:text-primary">
          <Timer aria-hidden="true" className="size-3.5 @max-[340px]:hidden" />
          <span className="text-[11px] tabular-nums">{label(speed)}</span>
        </Button>
      </DropdownMenu.Trigger>
    </TooltipButton>
    <DropdownMenu.Portal>
      <DropdownMenu.Content side="top" align="start" sideOffset={8} collisionPadding={8} className="dark player-menu">
        <DropdownMenu.RadioGroup value={String(speed)} onValueChange={value => onChange(Number(value))}>
          {speeds.map(value => <DropdownMenu.RadioItem key={value} value={String(value)}>
            <span>{label(value)}{value === 1 ? <small>Normal</small> : null}</span>
            <DropdownMenu.ItemIndicator><Check aria-hidden="true" /></DropdownMenu.ItemIndicator>
          </DropdownMenu.RadioItem>)}
        </DropdownMenu.RadioGroup>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>
}
