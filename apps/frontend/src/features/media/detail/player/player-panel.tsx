import type { ReactNode } from 'react'
import { ArrowLeft, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogDescription, DialogTitle, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { useSourcesBelow } from '@/hooks/use-media-query'

/** Beside the video on a wide screen and under it on a phone. The video stays in use. */
export function PlayerPanel({ open, onOpenChange, title, heading, description, actions, onBack, children }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** Shown in place of the title, which is then only for screen readers. */
  heading?: ReactNode
  /** Only for screen readers. */
  description: string
  actions?: ReactNode
  /** For a page inside the panel. */
  onBack?: () => void
  children: ReactNode
}) {
  const sheet = useSourcesBelow()
  return <Dialog modal={false} open={open} onOpenChange={onOpenChange}>
    {/* Pressing the video doesn't close this. */}
    <ReturnFocusDialogContent data-beside="" className="dark player-sheet player-panel" sheet={sheet} showCloseButton={false} onInteractOutside={event => event.preventDefault()}>
      <div className="player-panel-title">
        {onBack ? <Button type="button" variant="ghost" size="icon" aria-label="Back to audio and subtitles" autoFocus onClick={onBack}><ArrowLeft aria-hidden="true" /></Button> : null}
        {heading ? <><DialogTitle className="sr-only">{title}</DialogTitle>{heading}</> : <DialogTitle>{title}</DialogTitle>}
        {actions}
        <DialogClose asChild><Button type="button" variant="ghost" size="icon" aria-label="Close"><X aria-hidden="true" /></Button></DialogClose>
      </div>
      <DialogDescription className="sr-only">{description}</DialogDescription>
      {children}
    </ReturnFocusDialogContent>
  </Dialog>
}
