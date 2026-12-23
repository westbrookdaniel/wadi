import { useState } from 'react'
import { Check, Ellipsis, type LucideIcon } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { useAfterClose } from '@/hooks/use-after-close'
import { useIsPhone } from '@/hooks/use-media-query'
import { useDeviceStore } from '@/store/device-store'
import { cn } from '@/lib/utils'
import { menuItem, menuPanel, sheetPanel } from './menu-styles'

export type MenuOption = { label: string; icon?: LucideIcon; onSelect: () => void; danger?: boolean; disabled?: boolean; /** A choice, and whether it is the current one. */ checked?: boolean }

/** The "…" menu: a popover with a pointer, a sheet of buttons on a phone or TV. */
export function OptionsMenu({ label, options }: { label: string; options: MenuOption[] }) {
  const [open, setOpen] = useState(false), { afterClose, onCloseAutoFocus } = useAfterClose()
  const tvMode = useDeviceStore(state => state.tvMode), phone = useIsPhone()
  const button = <button type="button" aria-label={label} className="grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted"><Ellipsis className="size-5" aria-hidden="true" /></button>
  const content = (option: MenuOption) => {
    const Icon = option.icon
    return <>{Icon ? <Icon className="size-[18px] shrink-0 opacity-70" aria-hidden="true" /> : null}<span className="min-w-0 flex-1 truncate text-left">{option.label}</span>{option.checked ? <Check className="size-4 shrink-0" aria-hidden="true" /> : null}</>
  }
  if (tvMode || phone) return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>{button}</DialogTrigger>
    <DialogContent onCloseAutoFocus={onCloseAutoFocus} className={tvMode ? undefined : sheetPanel}>
      <DialogTitle className="[overflow-wrap:anywhere]">{label}</DialogTitle><DialogDescription className="sr-only">Choose an option.</DialogDescription>
      <div className="grid gap-1">{options.map(option => <button key={option.label} type="button" aria-pressed={option.checked} disabled={option.disabled} className={cn(menuItem, 'min-h-[54px] hover:bg-muted', option.danger && 'text-destructive')} onClick={() => { afterClose(option.onSelect); setOpen(false) }}>{content(option)}</button>)}</div>
    </DialogContent>
  </Dialog>
  return <DropdownMenu.Root open={open} onOpenChange={setOpen}>
    <DropdownMenu.Trigger asChild>{button}</DropdownMenu.Trigger>
    <DropdownMenu.Portal><DropdownMenu.Content onCloseAutoFocus={onCloseAutoFocus} align="end" sideOffset={6} collisionPadding={12} className={cn(menuPanel, 'w-56')}>
      {options.map(option => option.checked === undefined
        ? <DropdownMenu.Item key={option.label} disabled={option.disabled} className={cn(menuItem, option.danger && 'text-destructive')} onSelect={() => afterClose(option.onSelect)}>{content(option)}</DropdownMenu.Item>
        : <DropdownMenu.CheckboxItem key={option.label} checked={option.checked} disabled={option.disabled} className={menuItem} onSelect={() => afterClose(option.onSelect)}>{content(option)}</DropdownMenu.CheckboxItem>)}
    </DropdownMenu.Content></DropdownMenu.Portal>
  </DropdownMenu.Root>
}
