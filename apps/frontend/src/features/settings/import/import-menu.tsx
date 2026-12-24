import { ChevronDown, Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { OptionsMenu } from '../options-menu'

export function StremioTile({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn('grid size-7 shrink-0 place-items-center rounded-lg bg-[#7b5bf5]', className)}><svg viewBox="0 0 24 24" className="size-3.5 fill-white"><path d="M7 4v16l13-8z" /></svg></span>
}

/** The mark of the app's own icon, in the colours of the theme. */
export function WadiTile({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn('grid size-7 shrink-0 place-items-center rounded-lg bg-background ring-1 ring-border', className)}><svg viewBox="8 8 48 48" className="size-[66%] fill-none stroke-primary-text stroke-[7]" strokeLinecap="round" strokeLinejoin="round"><path d="M13 17 23 46 32 29 41 46 51 17" /></svg></span>
}

/** Every place things can be brought in from. */
export function ImportMenu({ onStremio, onWadi }: { onStremio: () => void; onWadi: () => void }) {
  return <OptionsMenu label="Import from" options={[{ label: 'Stremio', icon: () => <StremioTile />, onSelect: onStremio }, { label: 'Wadi', icon: () => <WadiTile />, onSelect: onWadi }]}
    trigger={<Button variant="secondary" type="button" className="h-11 rounded-xl px-4 text-[15px]"><Download className="size-[18px]!" aria-hidden="true" />Import from<ChevronDown className="size-[18px]!" aria-hidden="true" /></Button>} />
}
