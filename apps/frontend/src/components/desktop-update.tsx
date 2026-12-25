import { Download, RefreshCw } from 'lucide-react'
import { useDesktopUpdate } from '@/hooks/use-desktop-update'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export function DesktopUpdateControl() {
  const { state, busy, offer } = useDesktopUpdate()
  if (!offer) return null
  const Icon = state.kind === 'ready' ? RefreshCw : Download
  return <Tooltip>
    <TooltipTrigger asChild><button type="button" aria-label={offer.label} aria-disabled={busy} onClick={() => { if (!busy) offer.accept() }} className="absolute bottom-5 left-1/2 grid size-12 -translate-x-1/2 place-items-center rounded-full bg-primary/15 text-primary-text hover:bg-primary/25 focus-visible:outline-2 focus-visible:outline-ring max-[800px]:bottom-20 max-[800px]:left-8">
      <Icon className="size-5" aria-hidden="true" />
    </button></TooltipTrigger>
    <TooltipContent side="right">{offer.label}</TooltipContent>
  </Tooltip>
}
