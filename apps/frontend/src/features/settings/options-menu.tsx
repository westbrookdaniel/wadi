import { useState, type ComponentType, type ReactElement } from 'react'
import { Check, Ellipsis } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { useAfterClose } from '@/hooks/use-after-close'
import { useIsPhone } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'
import { menuItem, menuPanel } from './menu-styles'

export type MenuOption = { label: string; /** Beside the label, to tell two of the same name apart. */ detail?: string; icon?: ComponentType<{ className?: string }>; onSelect: () => void; danger?: boolean; disabled?: boolean; /** A choice, and whether it is the current one. */ checked?: boolean }

/** A menu behind "…" or another button: a popover with a pointer, a sheet of buttons on a phone. */
export function OptionsMenu({ label, options, trigger, align = 'end', className = 'grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted' }: {
  label: string; options: MenuOption[]; trigger?: ReactElement; align?: 'start' | 'end'; /** The look of the "…" button, in place of the usual one. */ className?: string
}) {
  const [open, setOpen] = useState(false), { afterClose, onCloseAutoFocus } = useAfterClose()
  const phone = useIsPhone()
  const button = trigger ?? <button type="button" aria-label={label} className={className}><Ellipsis className="size-5" aria-hidden="true" /></button>
  const content = (option: MenuOption) => {
    const Icon = option.icon
    return <>{Icon ? <Icon className="size-[18px] shrink-0 opacity-70" aria-hidden="true" /> : null}<span className="min-w-0 flex-1 truncate text-left">{option.label}</span>{option.detail ? <span className="max-w-[45%] truncate text-sm font-normal text-muted-foreground">{option.detail}</span> : null}{option.checked ? <Check className="size-4 shrink-0" aria-hidden="true" /> : null}</>
  }
  if (phone) return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>{button}</DialogTrigger>
    <DialogContent onCloseAutoFocus={onCloseAutoFocus} sheet>
      <DialogTitle className="[overflow-wrap:anywhere]">{label}</DialogTitle><DialogDescription className="sr-only">Choose an option.</DialogDescription>
      <div className="grid gap-1">{options.map((option, index) => <button key={index} type="button" aria-pressed={option.checked} disabled={option.disabled} className={cn(menuItem, 'min-h-[54px] hover:bg-muted', option.danger && 'text-destructive')} onClick={() => { afterClose(option.onSelect); setOpen(false) }}>{content(option)}</button>)}</div>
    </DialogContent>
  </Dialog>
  return <DropdownMenu.Root open={open} onOpenChange={setOpen}>
    <DropdownMenu.Trigger asChild>{button}</DropdownMenu.Trigger>
    <DropdownMenu.Portal><DropdownMenu.Content onCloseAutoFocus={onCloseAutoFocus} align={align} sideOffset={6} collisionPadding={12} className={cn(menuPanel, 'w-max min-w-56 max-w-72')}>
      {options.map((option, index) => option.checked === undefined
        ? <DropdownMenu.Item key={index} disabled={option.disabled} className={cn(menuItem, option.danger && 'text-destructive')} onSelect={() => afterClose(option.onSelect)}>{content(option)}</DropdownMenu.Item>
        : <DropdownMenu.CheckboxItem key={index} checked={option.checked} disabled={option.disabled} className={menuItem} onSelect={() => afterClose(option.onSelect)}>{content(option)}</DropdownMenu.CheckboxItem>)}
    </DropdownMenu.Content></DropdownMenu.Portal>
  </DropdownMenu.Root>
}
