import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Bell, LayoutGrid, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogTitle, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { appNavigationItem } from '@/lib/styles'
import { cn } from '@/lib/utils'
import { NewEpisodesPanel, type OpenMedia } from '../catalog/new-episodes'
import { NewCount } from '../catalog/new-episodes-bell'
import { useNewEpisodes } from '../catalog/new-episodes-state'
import { navItems, shortcutPaths, type NavPath } from './nav-items'

const [left, right] = shortcutPaths.map(path => navItems.find(item => item.path === path)!)

/** The middle of the bar on a phone. More ways to find something to watch spring out of it, and stay there to be pressed. */
export function Shortcuts({ activePath, onNavigate, onOpenMedia }: { activePath: string; onNavigate: (path: NavPath) => void; onOpenMedia: OpenMedia }) {
  const list = useNewEpisodes(), { on, count } = list
  const [open, setOpen] = useState(false), [keys, setKeys] = useState(false), [over, setOver] = useState(-1)
  const button = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null), opening = useRef(false)
  const choices = () => [...menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []]
  const close = () => { setOpen(false); setOver(-1); button.current?.focus() }

  useEffect(() => {
    if (!open) return
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    // Covered for the eyes, so nothing to read there either.
    const page = document.querySelector('main')
    page?.setAttribute('inert', '')
    // Before the page hears it, which may use Escape too.
    const key = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() } }
    const press = (event: globalThis.PointerEvent) => { if (![button, menu].some(part => part.current?.contains(event.target as Node))) close() }
    document.addEventListener('keydown', key, true); document.addEventListener('pointerdown', press, true)
    return () => { page?.removeAttribute('inert'); document.removeEventListener('keydown', key, true); document.removeEventListener('pointerdown', press, true) }
  }, [open])

  const move = (event: KeyboardEvent) => {
    const items = choices(), at = items.indexOf(document.activeElement as HTMLElement)
    const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key]
    if (event.key === 'Tab') close()
    if (to === undefined) return
    event.preventDefault()
    setKeys(true)
    items.at(to % items.length)?.focus()
  }
  // One press can open it, slide to a choice and let go there. A second finger has no say.
  const under = (event: PointerEvent) => document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[role="menuitem"]') ?? null
  const held = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (!event.isPrimary || event.button !== 0) return
      opening.current = !open
      if (open) return
      event.currentTarget.setPointerCapture?.(event.pointerId)
      setKeys(false); setOpen(true)
    },
    onPointerMove: (event: PointerEvent) => { if (event.isPrimary && open && opening.current && event.buttons) setOver(choices().indexOf(under(event)!)) },
    onPointerUp: (event: PointerEvent) => { if (event.isPrimary && open && opening.current) { setOver(-1); under(event)?.click() } },
    // The phone took the finger for a gesture of its own.
    onPointerCancel: (event: PointerEvent) => { if (event.isPrimary && opening.current) close() },
    // The focus belongs to the first choice.
    onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault(),
    // A key has no `detail`. A press that opened it has done its work already.
    onClick: (event: { detail: number }) => { if (event.detail && opening.current) { opening.current = false; return } if (open) close(); else { setKeys(true); setOpen(true) } },
  }

  const current = shortcutPaths.some(path => path === activePath)
  const page = ({ path, label, icon }: typeof left) => ({ label, icon, count: 0, current: path === activePath, onSelect: () => onNavigate(path) })
  const shown = [page(left), ...(on ? [{ label: 'New episodes', icon: Bell, count, current: false, onSelect: () => list.setOpen(true) }] : []), page(right)]
  return <>
    <Button ref={button} variant="ghost" size="icon-lg" type="button" aria-label={on && count ? `Shortcuts, ${count} new` : 'Shortcuts'} aria-haspopup="menu" aria-expanded={open} aria-current={current || undefined} {...held}
      className={cn(appNavigationItem, 'relative touch-none select-none *:col-start-1 *:row-start-1 grid place-items-center *:transition-opacity *:duration-200 [&_svg]:transition-[opacity,rotate,scale]', current && 'scale-[1.06] bg-muted text-foreground', 'shortcuts-button aria-expanded:bg-primary aria-expanded:text-primary-foreground')}>
      <LayoutGrid aria-hidden="true" className={cn(open && 'scale-50 opacity-0')} /><X aria-hidden="true" className={cn(!open && 'scale-50 -rotate-90 opacity-0')} />
      {on && count ? <span data-new="" aria-hidden="true" className={cn('absolute top-[9px] right-[9px] size-[11px] rounded-full bg-primary ring-[3px] ring-sidebar', open && 'opacity-0')} /> : null}
    </Button>
    <span role="status" className="sr-only">{on && count ? `New episodes, ${count} new` : ''}</span>
    {/* Only a menu while it is open, as others look for one on the page. */}
    {createPortal(<div ref={menu} role={open ? 'menu' : undefined} aria-label="Shortcuts" data-state={open ? 'open' : 'closed'} data-shortcuts={shown.length} data-keys={keys || undefined} className="shortcuts" onKeyDown={move}>
      <div className="shortcuts-veil" onClick={close} />
      {shown.map(({ label, icon: Icon, count, current, onSelect }, index) => <button key={label} type="button" role="menuitem" tabIndex={-1} aria-label={count ? `${label}, ${count} new` : label} aria-current={current ? 'page' : undefined} data-over={over === index || undefined}
        onClick={() => { close(); onSelect() }}>
        <span className="shortcut-circle"><Icon aria-hidden="true" /><NewCount count={count} className="-top-[3px] -right-[3px] h-[22px] min-w-[22px] px-[6px] text-[13px]" /></span>{label}
      </button>)}
    </div>, document.body)}
    <Dialog open={list.open} onOpenChange={list.setOpen}>
      <ReturnFocusDialogContent sheet aria-describedby={undefined} onOpenAutoFocus={event => { event.preventDefault(); (event.currentTarget as HTMLElement).focus() }} className="min-h-[62dvh] content-start gap-1 overflow-x-hidden">
        <NewEpisodesPanel sheet list={list} title={DialogTitle} onOpenMedia={onOpenMedia} />
      </ReturnFocusDialogContent>
    </Dialog>
  </>
}
