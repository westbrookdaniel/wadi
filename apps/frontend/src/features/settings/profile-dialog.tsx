import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Tabs } from 'radix-ui'
import { z } from 'zod'
import { createProfile, deleteProfile, profilesQuery, queryKeys, updateProfile } from '@/api/queries'
import type { Profile } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useIsPhone } from '@/hooks/use-media-query'
import { TYPING_DELAY } from '@/lib/autosave'
import { notALogin } from '@/lib/passwords'
import { cn } from '@/lib/utils'
import { isImageLink, profileColours, profilePictures } from '../../../shared/avatars.js'
import { ProfileAvatar } from '../app-shell/profile-avatar'
import { Choices } from './controls'

const profileSchema = z.object({
  name: z.string().trim().min(1, 'Enter a profile name.').max(32, 'Use 32 characters or fewer.'),
  link: z.string().trim().max(2048).refine(value => !value || isImageLink(value), 'Enter a link that starts with https:// or http://.'),
})
type Tab = 'pictures' | 'colours' | 'own'
const tabs: { value: Tab; label: string }[] = [{ value: 'pictures', label: 'Pictures' }, { value: 'colours', label: 'Colours' }, { value: 'own', label: 'Your own' }]

/** Adds a profile when `profile` is null, otherwise edits or deletes it. Mount it to open it. */
export function ProfileDialog({ profile, onClose }: { profile: Profile | null; onClose: () => void }) {
  const client = useQueryClient(), profiles = useQuery(profilesQuery()), phone = useIsPhone()
  const saved = profile?.avatar_key, linked = saved !== undefined && isImageLink(saved)
  const [name, setName] = useState(profile?.name ?? '')
  // A link wins while there is one, and emptying it goes back to what was chosen before.
  const [link, setLink] = useState(linked ? saved : '')
  const [chosen, setChosen] = useState(() => saved !== undefined && !linked ? saved : (profilePictures.find(({ key }) => !profiles.data?.some(other => other.avatar_key === key)) ?? profilePictures[0]).key)
  const [tab, setTab] = useState<Tab>(linked ? 'own' : profileColours.some(({ key }) => key === saved) ? 'colours' : 'pictures')
  const [problems, setProblems] = useState<{ name?: string[]; link?: string[] }>({}), [deleting, setDeleting] = useState(false)
  // Save can be pressed with the field scrolled away, or on another tab.
  useEffect(() => { document.getElementById(problems.name ? 'profile-name' : problems.link ? 'profile-link' : '')?.focus() }, [problems])
  const avatarKey = link.trim() || chosen
  // A link is shown once typing stops: half of one is the address of someone else's site.
  const [typed, setTyped] = useState(link)
  useEffect(() => { const timer = setTimeout(() => setTyped(link), TYPING_DELAY); return () => clearTimeout(timer) }, [link])
  const save = useMutation({
    mutationFn: (name: string) => profile ? updateProfile(profile.id, name, avatarKey, null) : createProfile(name, avatarKey, null),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: queryKeys.profiles }); onClose() },
  })
  const remove = useMutation({
    mutationFn: deleteProfile,
    onSuccess: async () => { onClose(); await Promise.all([client.invalidateQueries({ queryKey: queryKeys.profiles }), client.invalidateQueries({ queryKey: queryKeys.me })]) },
  })
  const busy = save.isPending || remove.isPending, only = (profiles.data?.length ?? 0) < 2
  const error = (save.error ?? remove.error)?.message, problem = error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null
  const circles = (label: string, options: typeof profilePictures) => <Choices label={label} value={avatarKey} onChange={key => { setChosen(key); setLink('') }}
    className="grid grid-cols-4 gap-3.5 min-[560px]:grid-cols-6 min-[560px]:gap-4"
    itemClassName="scroll-mt-12 scroll-mb-24 rounded-full ring-primary ring-offset-[3px] ring-offset-popover outline-offset-[7px] focus-visible:outline-2 focus-visible:outline-ring aria-checked:ring-2"
    options={options.map(option => ({ value: option.key, label: option.name, content: <ProfileAvatar name={name} avatarKey={option.key} themeColor={null} className="aspect-square w-full border-0 text-3xl shadow-none" /> }))} />
  const panels: Record<Tab, React.ReactNode> = {
    pictures: circles('Picture', profilePictures),
    colours: circles('Colour', profileColours),
    own: <div className="grid gap-2">
      <Input {...notALogin} id="profile-link" type="url" aria-label="Image link" placeholder="https://example.com/photo.jpg" maxLength={2048} value={link} aria-invalid={problems.link ? true : undefined} aria-describedby="profile-link-error" onChange={event => setLink(event.target.value)} />
      {problems.link ? <p id="profile-link-error" role="alert" className="text-sm text-destructive">{problems.link[0]}</p> : null}
    </div>,
  }
  // On a phone the sheet takes the focus, so the keyboard does not cover the pictures.
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}><ReturnFocusDialogContent sheet={phone} showCloseButton={false} className={deleting ? undefined : phone ? 'pb-0' : 'pb-0 sm:max-w-[42rem]'}
    {...(deleting ? undefined : { 'aria-describedby': undefined })} onOpenAutoFocus={event => { if (phone) { event.preventDefault(); (event.currentTarget as HTMLElement).focus() } }}>
    {deleting && profile ? <>
      <DialogHeader><DialogTitle className="[overflow-wrap:anywhere]">Delete {profile.name}?</DialogTitle><DialogDescription>This removes the profile’s lists, watch history and settings. It can’t be undone.</DialogDescription></DialogHeader>
      {problem}
      <DialogFooter><Button type="button" variant="secondary" disabled={busy} onClick={() => { remove.reset(); setDeleting(false) }}>Cancel</Button><Button type="button" variant="destructive" disabled={busy} onClick={() => remove.mutate(profile.id)}>Delete profile</Button></DialogFooter>
    </> : <form noValidate className="@container grid min-w-0 grid-cols-[minmax(0,1fr)]" onSubmit={event => {
      event.preventDefault()
      const parsed = profileSchema.safeParse({ name, link })
      const found = parsed.success ? {} : z.flattenError(parsed.error).fieldErrors
      setProblems(found)
      if (found.link && !found.name) setTab('own')
      if (parsed.success) save.mutate(parsed.data.name)
    }}>
      <DialogTitle className="sr-only">{profile ? 'Edit profile' : 'Add profile'}</DialogTitle>
      <div className="mb-4 flex flex-wrap items-center gap-4 sm:mb-6 sm:gap-6">
        <ProfileAvatar name={name} avatarKey={link && typed.trim() || chosen} themeColor={null} className="size-20 border-0 text-4xl shadow-none sm:size-28 sm:text-5xl [@media(max-height:500px)]:size-16 [@media(max-height:500px)]:text-3xl" />
        <div className="grid min-w-0 flex-1 basis-40 gap-2"><Label htmlFor="profile-name">Name</Label><Input {...notALogin} id="profile-name" maxLength={32} value={name} aria-invalid={problems.name ? true : undefined} aria-describedby="profile-name-error" onChange={event => setName(event.target.value)} />{problems.name ? <p id="profile-name-error" role="alert" className="text-sm text-destructive">{problems.name[0]}</p> : null}</div>
      </div>
      <Tabs.Root value={tab} onValueChange={value => setTab(value as Tab)}>
        <Tabs.List aria-label="Picture" className="settings-segmented mb-4 flex-wrap sm:mb-5 sm:w-80">{tabs.map(({ value, label }) => <Tabs.Trigger key={value} value={value} className="min-w-fit! focus-visible:outline-2 focus-visible:outline-ring">{label}</Tabs.Trigger>)}</Tabs.List>
        {/* All as tall as the pictures, so the tabs stay under the pointer. */}
        <div className="grid">{tabs.map(({ value }) => <Tabs.Content key={value} value={value} forceMount tabIndex={-1} inert={value !== tab} className={cn('col-start-1 row-start-1 min-w-0 outline-none', value !== tab && 'invisible')}>{panels[value]}</Tabs.Content>)}</div>
      </Tabs.Root>
      {/* With large text on a small phone it would cover the rest, so there it comes last instead. */}
      <div className="bottom-0 @min-[15rem]:sticky z-10 -mx-6 mt-4 grid gap-3 bg-popover px-6 pt-1 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-4 before:bg-linear-to-t before:from-popover pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {problem}
        <div className="flex flex-wrap justify-end gap-2">
          {profile && !only ? <Button type="button" variant="ghost" className="mr-auto -ml-2.5 px-2.5 font-normal text-muted-foreground" disabled={busy} onClick={() => { save.reset(); setDeleting(true) }}>Delete profile</Button> : null}
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>Save</Button>
        </div>
      </div>
    </form>}
  </ReturnFocusDialogContent></Dialog>
}
