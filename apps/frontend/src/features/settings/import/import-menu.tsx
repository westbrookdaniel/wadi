import { ChevronDown, Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { OptionsMenu } from '../options-menu'

export function StremioTile({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn('grid size-7 shrink-0 place-items-center rounded-lg bg-[#7b5bf5]', className)}><svg viewBox="0 0 24 24" className="size-3.5 fill-white"><path d="M7 4v16l13-8z" /></svg></span>
}

/** Every place things can be brought in from. */
export function ImportMenu({ onStremio }: { onStremio: () => void }) {
  return <OptionsMenu label="Import from" options={[{ label: 'Stremio', icon: () => <StremioTile />, onSelect: onStremio }]}
    trigger={<Button variant="secondary" type="button" className="h-11 rounded-xl px-4 text-[15px]"><Download className="size-[18px]!" aria-hidden="true" />Import from<ChevronDown className="size-[18px]!" aria-hidden="true" /></Button>} />
}
