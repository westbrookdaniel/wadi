import { Suspense, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Check, Download, LogOut, Plus, Puzzle, Settings, User, UserPlus, type LucideIcon } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { meQuery, profilesQuery } from '@/api/queries'
import type { Profile } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { toast } from '@/components/ui/toast-context'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAfterClose } from '@/hooks/use-after-close'
import { useDesktopUpdate } from '@/hooks/use-desktop-update'
import { useIsPhone } from '@/hooks/use-media-query'
import { lazyPage } from '@/lib/lazy-page'
import { appNavigationItem } from '@/lib/styles'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/app-store'
import { ProfileAvatar } from '../app-shell/profile-avatar'
import { menuItem, menuPanel, sheetPanel } from './menu-styles'
import { PROFILE_LIMIT, useSignOut, useSwitchProfile } from './use-session'

// The menu is on every page, so what it opens is loaded only when it is opened.
const ProfileDialog = lazyPage(() => import('./profile-dialog').then(module => module.ProfileDialog))
const InviteDialog = lazyPage(() => import('../invites/invite-dialog').then(module => module.InviteDialog))

type Action = { label: string; icon: LucideIcon; onSelect: () => void; quiet?: boolean }
const name = 'Profile and settings'

/** Everything behind the profile picture: a menu with a pointer, a sheet on a phone, a dialog on a TV. */
export function ProfileMenu({ active, tv = false }: { active: boolean; tv?: boolean }) {
  const [open, setOpen] = useState(false), [dialog, setDialog] = useState<'profile' | 'invite' | null>(null), { afterClose, onCloseAutoFocus } = useAfterClose()
  const token = useAppStore(state => state.token), activeProfileId = useAppStore(state => state.activeProfileId)
  const profiles = useQuery({ ...profilesQuery(), enabled: Boolean(token) }).data ?? []
  // The server checks the role again. Typing emails and sharing a link are impractical on a TV.
  const invites = useQuery(meQuery(Boolean(token))).data?.role === 'admin' && !tv
  const current = profiles.find(profile => profile.id === activeProfileId)
  const navigate = useNavigate(), switchProfile = useSwitchProfile(), signOut = useSignOut(), update = useDesktopUpdate(), phone = useIsPhone() && !tv
  const busy = switchProfile.isPending || signOut.isPending

  const choose = (profile: Profile) => { if (profile.id !== activeProfileId && !busy) switchProfile.mutate(profile.id, { onError: () => toast({ title: `Couldn’t switch to ${profile.name}. Please try again.`, tone: 'error' }) }) }
  const add: Action | null = profiles.length && profiles.length < PROFILE_LIMIT ? { label: 'Add profile', icon: Plus, quiet: true, onSelect: () => setDialog('profile') } : null
  const actions: Action[] = [
    ...(update.state.kind === 'available' ? [{ label: `Update to ${update.state.version}`, icon: Download, onSelect: () => void update.run('download') }] : []),
    { label: 'Settings', icon: Settings, onSelect: () => void navigate({ to: '/settings' }) },
    { label: 'Addons', icon: Puzzle, onSelect: () => void navigate({ to: '/settings/addons' }) },
    ...(invites ? [{ label: 'Invite someone', icon: UserPlus, onSelect: () => setDialog('invite') }] : []),
    { label: 'Sign out', icon: LogOut, onSelect: () => { if (!busy) signOut.mutate() } },
  ]
  const avatar = (profile: Profile, className: string) => <ProfileAvatar name={profile.name} avatarKey={profile.avatar_key} themeColor={profile.theme_color} className={cn('shrink-0 border-0 shadow-none', className)} />
  const line = ({ label, icon: Icon, quiet }: Action) => <><span className="grid w-7 shrink-0 place-items-center text-muted-foreground"><Icon className="size-[18px]" aria-hidden="true" /></span><span className={cn('min-w-0 flex-1 truncate text-left', quiet && 'text-muted-foreground')}>{label}</span></>
  const person = (profile: Profile) => <>{avatar(profile, 'size-7 text-xs')}<span className="min-w-0 flex-1 truncate text-left" title={profile.name}>{profile.name}</span>{profile.id === activeProfileId ? <Check className="size-[18px] shrink-0" aria-hidden="true" /> : null}</>
  const run = (action: () => void) => () => { afterClose(action); setOpen(false) }
  const picture = current ? avatar(current, 'size-7 text-sm') : <User aria-hidden="true" />

  const button = tv ? <button type="button" aria-label={name} aria-current={active ? 'page' : undefined}>{current ? avatar(current, 'size-[1.4rem] text-[.7rem]') : <User aria-hidden="true" />}<span className="truncate">{current?.name ?? 'Profile'}</span></button>
    : <Button variant="ghost" size="icon-lg" type="button" aria-label={name} aria-current={active ? 'page' : undefined} aria-busy={busy || undefined}
      className={cn(appNavigationItem, 'data-[state=open]:bg-muted', active && 'scale-[1.06] bg-muted text-foreground', busy && 'opacity-60')}>{picture}</Button>

  const menu = tv || phone ? <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>{button}</DialogTrigger>
    <DialogContent onCloseAutoFocus={onCloseAutoFocus} showCloseButton={tv} className={tv ? undefined : cn(sheetPanel, 'gap-3')}>
      <DialogTitle className={tv ? undefined : 'sr-only'}>{name}</DialogTitle><DialogDescription className="sr-only">Switch profile, open settings or sign out.</DialogDescription>
      {tv ? <div className="grid gap-1">{profiles.map(profile => <button key={profile.id} type="button" aria-label={profile.name} aria-pressed={profile.id === activeProfileId} data-tv-default={profile.id === activeProfileId ? '' : undefined} className={cn(menuItem, 'hover:bg-muted')} onClick={run(() => choose(profile))}>{person(profile)}</button>)}{add ? <button type="button" className={cn(menuItem, 'hover:bg-muted')} onClick={run(add.onSelect)}>{line(add)}</button> : null}</div>
        : <div className="flex flex-wrap justify-center gap-y-3 pt-2">{profiles.map(profile => <button key={profile.id} type="button" aria-label={profile.name} aria-pressed={profile.id === activeProfileId} onClick={run(() => choose(profile))} className="grid w-1/4 max-w-[92px] justify-items-center gap-2 rounded-xl p-1.5 text-sm font-medium active:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
          {avatar(profile, cn('size-[60px] text-[26px]', profile.id === activeProfileId && 'ring-2 ring-primary ring-offset-[3px] ring-offset-popover'))}<span className="w-full truncate">{profile.name}</span></button>)}
          {add ? <button type="button" aria-label="Add profile" onClick={run(add.onSelect)} className="grid w-1/4 max-w-[92px] justify-items-center gap-2 rounded-xl p-1.5 text-sm font-medium text-muted-foreground active:bg-muted focus-visible:outline-2 focus-visible:outline-ring"><span className="grid size-[60px] place-items-center rounded-full bg-muted"><Plus className="size-5" aria-hidden="true" /></span>Add</button> : null}</div>}
      <div className="grid gap-1 border-t border-border pt-3">{actions.map(action => <button key={action.label} type="button" className={cn(menuItem, 'min-h-[54px] hover:bg-muted')} onClick={run(action.onSelect)}>{line(action)}</button>)}</div>
      {tv ? null : <DialogClose className="sr-only focus-visible:not-sr-only">Close</DialogClose>}
    </DialogContent>
  </Dialog> : <DropdownMenu.Root open={open} onOpenChange={setOpen}>
    <Tooltip><TooltipTrigger asChild><DropdownMenu.Trigger asChild>{button}</DropdownMenu.Trigger></TooltipTrigger><TooltipContent side="right">{name}</TooltipContent></Tooltip>
    <DropdownMenu.Portal><DropdownMenu.Content onCloseAutoFocus={onCloseAutoFocus} side="right" align="end" sideOffset={38} alignOffset={-84} collisionPadding={12} aria-label={name} className={cn(menuPanel, 'w-[276px]')}>
      {profiles.map(profile => <DropdownMenu.CheckboxItem key={profile.id} checked={profile.id === activeProfileId} disabled={busy} className={cn(menuItem, profile.id === activeProfileId && 'bg-muted')} onSelect={() => afterClose(() => choose(profile))}>{person(profile)}</DropdownMenu.CheckboxItem>)}
      {add ? <DropdownMenu.Item className={menuItem} onSelect={() => afterClose(add.onSelect)}>{line(add)}</DropdownMenu.Item> : null}
      {profiles.length ? <DropdownMenu.Separator className="mx-1 my-2 h-px bg-border" /> : null}
      {actions.map(action => <DropdownMenu.Item key={action.label} className={menuItem} onSelect={() => afterClose(action.onSelect)}>{line(action)}</DropdownMenu.Item>)}
    </DropdownMenu.Content></DropdownMenu.Portal>
  </DropdownMenu.Root>
  return <>{menu}<Suspense fallback={null}>{dialog === 'profile' ? <ProfileDialog profile={null} onClose={() => setDialog(null)} /> : dialog === 'invite' ? <InviteDialog onClose={() => setDialog(null)} /> : null}</Suspense></>
}
