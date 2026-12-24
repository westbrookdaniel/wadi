import type { ComponentProps } from 'react'
import { Bell } from 'lucide-react'
import { Popover } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { pageZoom } from '@/lib/look'
import { appBell, appNavigationItem } from '@/lib/styles'
import { cn } from '@/lib/utils'
import { NewEpisodesPanel, type OpenMedia } from './new-episodes'
import { useNewEpisodes } from './new-episodes-state'

const Title = (props: ComponentProps<'h2'>) => <h2 {...props} />

/** What came out lately, at the top of the navigation. Phones have it behind the button in the middle of the bar. */
export function NewEpisodesBell({ onOpenMedia }: { onOpenMedia: OpenMedia }) {
  const list = useNewEpisodes(), { on, open, count, setOpen } = list
  if (!on) return null
  return <div className={appBell}><Popover.Root open={open} onOpenChange={setOpen}>
    <Tooltip><TooltipTrigger asChild><Popover.Trigger asChild>
      <Button variant="ghost" size="icon-lg" type="button" aria-label={count ? `New episodes, ${count} new` : 'New episodes'} className={cn(appNavigationItem, 'relative data-[state=open]:bg-muted data-[state=open]:text-foreground')}><Bell aria-hidden="true" /><NewCount count={count} className="ring-sidebar top-px -right-[3px] ring-[3px]" /></Button>
    </Popover.Trigger></TooltipTrigger><TooltipContent side="right">New episodes</TooltipContent></Tooltip>
    {/* While it is open the list says it. */}
    <span role="status" className="sr-only">{count && !open ? `New episodes, ${count} new` : ''}</span>
    <Popover.Portal><Popover.Content side="right" align="start" sideOffset={38 * pageZoom()} alignOffset={-4 * pageZoom()} collisionPadding={12} aria-label="New episodes"
      onOpenAutoFocus={event => { event.preventDefault(); (event.currentTarget as HTMLElement).focus() }}
      // Undo is outside, and leaves the list open.
      onInteractOutside={event => { if ((event.target as Element).closest('[data-toasts]')) event.preventDefault() }}
      className="z-50 flex max-h-[calc(var(--radix-popover-content-available-height)/var(--zoom)-var(--hint-bar))] w-[436px] max-w-[calc(var(--radix-popover-content-available-width)/var(--zoom))] origin-[var(--radix-popover-content-transform-origin)] flex-col overflow-hidden rounded-[22px] border border-border bg-popover px-3 pt-4 pb-3.5 text-popover-foreground shadow-[0_30px_80px_hsl(0_0%_0%/45%)] outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.97] motion-reduce:animate-none">
      <NewEpisodesPanel list={list} title={Title} onOpenMedia={onOpenMedia} />
    </Popover.Content></Popover.Portal>
  </Popover.Root></div>
}

export function NewCount({ count, className }: { count: number; className?: string }) {
  return count ? <span aria-hidden="true" className={cn('absolute grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-xs leading-none font-bold text-primary-foreground tabular-nums', className)}>{count}</span> : null
}
