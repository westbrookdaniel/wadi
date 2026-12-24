import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { createProfile, deleteProfile, profilesQuery, queryKeys, updateProfile } from '@/api/queries'
import type { Profile } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { notALogin } from '@/lib/passwords'
import { cn } from '@/lib/utils'
import { PROFILE_AVATAR_OPTIONS, ProfileAvatar, isAvatarImageUrl } from '../app-shell/profile-avatar'

const profileSchema = z.object({
  name: z.string().trim().min(1, 'Enter a profile name.').max(32, 'Use 32 characters or fewer.'),
  avatarKey: z.string().trim().max(2048).refine(value => PROFILE_AVATAR_OPTIONS.some(option => option.key === value) || isAvatarImageUrl(value), 'Choose a colour or enter an HTTP image URL.'),
})

/** Adds a profile when `profile` is null, otherwise edits or deletes it. Mount it to open it. */
export function ProfileDialog({ profile, onClose }: { profile: Profile | null; onClose: () => void }) {
  const client = useQueryClient(), profiles = useQuery(profilesQuery())
  const [name, setName] = useState(profile?.name ?? ''), [avatarKey, setAvatarKey] = useState(profile?.avatar_key ?? PROFILE_AVATAR_OPTIONS[0].key)
  const [problems, setProblems] = useState<{ name?: string[]; avatarKey?: string[] }>({}), [deleting, setDeleting] = useState(false)
  const save = useMutation({
    mutationFn: (value: z.infer<typeof profileSchema>) => profile ? updateProfile(profile.id, value.name, value.avatarKey, null) : createProfile(value.name, value.avatarKey, null),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: queryKeys.profiles }); onClose() },
  })
  const remove = useMutation({
    mutationFn: deleteProfile,
    onSuccess: async () => { onClose(); await Promise.all([client.invalidateQueries({ queryKey: queryKeys.profiles }), client.invalidateQueries({ queryKey: queryKeys.me })]) },
  })
  const busy = save.isPending || remove.isPending, only = (profiles.data?.length ?? 0) < 2
  const error = (save.error ?? remove.error)?.message
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}><ReturnFocusDialogContent className="sm:max-w-lg">
    {deleting && profile ? <>
      <DialogHeader><DialogTitle className="[overflow-wrap:anywhere]">Delete {profile.name}?</DialogTitle><DialogDescription>This removes the profile’s lists, watch history and settings. It can’t be undone.</DialogDescription></DialogHeader>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <DialogFooter><Button type="button" variant="secondary" disabled={busy} onClick={() => { remove.reset(); setDeleting(false) }}>Cancel</Button><Button type="button" variant="destructive" disabled={busy} onClick={() => remove.mutate(profile.id)}>Delete profile</Button></DialogFooter>
    </> : <form noValidate className="grid gap-5" onSubmit={event => {
      event.preventDefault()
      const parsed = profileSchema.safeParse({ name, avatarKey })
      setProblems(parsed.success ? {} : z.flattenError(parsed.error).fieldErrors)
      if (parsed.success) save.mutate(parsed.data)
    }}>
      <DialogHeader><DialogTitle>{profile ? 'Edit profile' : 'Add profile'}</DialogTitle><DialogDescription>{profile ? 'Change the name or picture.' : 'A profile has its own history, lists and settings.'}</DialogDescription></DialogHeader>
      <div className="grid gap-2"><Label htmlFor="profile-name">Name</Label><Input {...notALogin} id="profile-name" maxLength={32} value={name} aria-invalid={problems.name ? true : undefined} aria-describedby="profile-name-error" onChange={event => setName(event.target.value)} />{problems.name ? <p id="profile-name-error" role="alert" className="text-sm text-destructive">{problems.name[0]}</p> : null}</div>
      <div className="grid gap-3">
        <div className="flex items-center gap-4"><ProfileAvatar name={name || 'You'} avatarKey={avatarKey} themeColor={null} className="size-16 text-2xl shadow-none" /><div><p className="text-sm font-medium">Picture</p><p className="text-xs text-muted-foreground">Choose a colour or use your own image.</p></div></div>
        <div className="grid grid-cols-3 gap-2 min-[480px]:grid-cols-6">{PROFILE_AVATAR_OPTIONS.map(option => <button key={option.key} type="button" aria-label={`Use ${option.name} avatar`} aria-pressed={avatarKey === option.key} onClick={() => setAvatarKey(option.key)} className={cn('grid justify-items-center gap-1 rounded-xl p-1.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring', avatarKey === option.key && 'ring-2 ring-primary')}>
          <ProfileAvatar name={name || 'P'} avatarKey={option.key} themeColor={null} className="size-9 text-sm shadow-none" /><span className="text-xs text-muted-foreground">{option.name}</span></button>)}</div>
        <Label htmlFor="avatar-url" className="mt-1">Image URL</Label>
        <Input {...notALogin} id="avatar-url" type="url" placeholder="https://example.com/photo.jpg" maxLength={2048} value={avatarKey.startsWith('avatar-') ? '' : avatarKey} aria-invalid={problems.avatarKey ? true : undefined} onChange={event => setAvatarKey(event.target.value || PROFILE_AVATAR_OPTIONS[0].key)} />
        <p className="text-xs text-muted-foreground">Paste a direct link to an image. It will be cropped to a circle.</p>
        {problems.avatarKey ? <p role="alert" className="text-sm text-destructive">{problems.avatarKey[0]}</p> : null}
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {profile && only ? <p className="text-xs text-muted-foreground">This is your only profile, so it can’t be deleted.</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        {profile && !only ? <Button type="button" variant="ghost" className="mr-auto text-destructive hover:text-destructive max-sm:order-last max-sm:w-full" disabled={busy} onClick={() => { save.reset(); setDeleting(true) }}>Delete profile</Button> : null}
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>{profile ? 'Save changes' : 'Create profile'}</Button>
      </div>
    </form>}
  </ReturnFocusDialogContent></Dialog>
}
