import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { apiRequest } from '@/api/client'
import { meQuery, profilesQuery } from '@/api/queries'
import type { Profile } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogHeader, DialogTitle, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { PasswordInput } from '@/components/ui/password-input'
import { desktopBridge } from '@/lib/desktop'
import { newPassword, notALogin, offerToSave } from '@/lib/passwords'
import { useAppStore } from '@/store/app-store'
import { ProfileAvatar } from '../app-shell/profile-avatar'
import { ConnectedApps } from './connected-apps'
import { ActionButton, LoadError, PageHeader, Section, Setting, SettingRow, SettingsLoading } from './controls'
import { RestoreDialog } from './import/restore-dialog'
import { ProfileDialog } from './profile-dialog'
import { PROFILE_LIMIT, useSignOut } from './use-session'

const sourceCode = 'https://github.com/westbrookdaniel/wadi'

export function AccountSettings() {
  const me = useQuery(meQuery(true)), signOut = useSignOut()
  const [dialog, setDialog] = useState<'password' | 'delete' | null>(null), [restoring, setRestoring] = useState(false), [passwordChanged, setPasswordChanged] = useState(false)
  const download = useMutation({ mutationFn: async () => {
    const data = await apiRequest('/api/account/export')
    // One that stopped half way is no JSON. It must not become a file that looks whole.
    if (!data || typeof data !== 'object') throw new Error('Incomplete download')
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'wadi-account.json'
    document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000)
  } })
  const openPage = (path: '/terms' | '/privacy') => (event: React.MouseEvent) => { const desktop = desktopBridge(); if (desktop) { event.preventDefault(); void desktop.openPage(path) } }
  const header = <PageHeader title="Account" />
  if (me.isError && !me.data) return <>{header}<LoadError onRetry={() => void me.refetch()}>Couldn’t load your account.</LoadError></>
  if (!me.data) return <>{header}<SettingsLoading /></>
  return <>
    {header}
    <Section>
      <SettingRow id="email"><output id="setting-email" className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">{me.data.email}</output></SettingRow>
      <SettingRow id="password" help={passwordChanged ? <span role="status">Changed. Your other devices are signed out and connected apps no longer have access.</span> : undefined}><ActionButton aria-label="Change password" onClick={() => setDialog('password')}>Change</ActionButton></SettingRow>
    </Section>
    <Profiles />
    <ConnectedApps />
    <Section title="Leaving">
      <SettingRow id="download-data" stacked help={download.isSuccess ? <span role="status">Download ready. Keep it private: it includes addon links, which can hold private keys.</span> : 'Includes addon links, which can hold private keys'} error={download.error ? 'Couldn’t prepare your data. Please try again.' : null}><ActionButton disabled={download.isPending} onClick={() => download.mutate()}>{download.isPending ? 'Preparing…' : 'Download'}</ActionButton><Setting id="restore-data"><ActionButton id={undefined} aria-label="Restore your data" aria-describedby={undefined} onClick={() => setRestoring(true)}>Restore</ActionButton></Setting></SettingRow>
      <SettingRow id="sign-out"><ActionButton disabled={signOut.isPending} onClick={() => signOut.mutate()}>Sign out</ActionButton></SettingRow>
      <SettingRow id="delete-account" help="Removes every profile, list and addon"><ActionButton className="text-destructive" onClick={() => setDialog('delete')}>Delete</ActionButton></SettingRow>
    </Section>
    <Setting id="legal" className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground [&>a:hover]:text-foreground [&>a]:rounded [&>a]:py-1">
      <a href="/terms" onClick={openPage('/terms')}>Terms</a><a href="/privacy" onClick={openPage('/privacy')}>Privacy</a>
      <a href={sourceCode} onClick={event => { const desktop = desktopBridge(); if (desktop) { event.preventDefault(); void desktop.openExternal(sourceCode) } }}>Source code</a>
    </Setting>
    <RestoreDialog open={restoring} onClose={() => setRestoring(false)} opener='[data-setting="restore-data"] button' />
    {dialog ? <AccountDialog kind={dialog} email={me.data.email} onClose={() => setDialog(null)} onChanged={() => setPasswordChanged(true)} /> : null}
  </>
}

function Profiles() {
  const profiles = useQuery(profilesQuery())
  const [editing, setEditing] = useState<Profile | 'new' | null>(null)
  const full = (profiles.data?.length ?? 0) >= PROFILE_LIMIT
  const tile = 'grid min-w-0 justify-items-center gap-2.5 rounded-xl p-2 text-center text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring'
  return <Section id="profiles" title="Profiles">
    {profiles.isError && !profiles.data ? <LoadError onRetry={() => void profiles.refetch()}>Couldn’t load your profiles.</LoadError> : <div className="-mx-2 grid grid-cols-[repeat(auto-fill,88px)]">
      {profiles.data?.map(profile => <button key={profile.id} type="button" aria-label={`Edit ${profile.name}`} title={profile.name} className={tile} onClick={() => setEditing(profile)}><ProfileAvatar name={profile.name} avatarKey={profile.avatar_key} themeColor={profile.theme_color} className="size-[60px] border-0 text-[26px] shadow-none" /><span className="w-full truncate">{profile.name}</span></button>)}
      {full || !profiles.data ? null : <button type="button" aria-label="Add profile" className={`${tile} text-muted-foreground`} onClick={() => setEditing('new')}><span className="grid size-[60px] place-items-center rounded-full bg-muted"><Plus className="size-5" aria-hidden="true" /></span>Add</button>}
    </div>}
    <p className="pt-1 text-[13px] text-muted-foreground">{full ? `That’s the limit of ${PROFILE_LIMIT} profiles. ` : ''}Choose one to edit or delete it.</p>
    {editing ? <ProfileDialog profile={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
  </Section>
}

function AccountDialog({ kind, email, onClose, onChanged }: { kind: 'password' | 'delete'; email: string; onClose: () => void; onChanged: () => void }) {
  const client = useQueryClient()
  const [current, setCurrent] = useState(''), [next, setNext] = useState(''), [confirmation, setConfirmation] = useState('')
  const submit = useMutation({
    // Never keep a password in the mutation cache.
    gcTime: 0,
    mutationFn: async () => {
      if (kind === 'delete') return apiRequest('/api/account', { method: 'DELETE', body: { email: confirmation, password: current } })
      return apiRequest('/api/account/password', { method: 'POST', body: { currentPassword: current, newPassword: next } })
    },
    onSuccess: () => {
      if (kind === 'delete') { useAppStore.getState().setToken(null); client.clear() }
      else { offerToSave(email, next); onChanged(); void client.invalidateQueries({ queryKey: ['account-integrations'] }) }
      onClose()
    },
  })
  const password = (id: string, label: string, value: string, set: (value: string) => void, props: React.ComponentProps<typeof PasswordInput>) => <div className="grid gap-2 text-sm"><label htmlFor={id} className="w-fit">{label}</label><PasswordInput {...props} id={id} name={id} required className="h-11" value={value} onChange={event => set(event.target.value)} masked={submit.isPending} /></div>
  return <Dialog open onOpenChange={open => { if (!open && !submit.isPending) onClose() }}><ReturnFocusDialogContent>
    <DialogHeader><DialogTitle>{kind === 'delete' ? 'Delete your account?' : 'Change password'}</DialogTitle><DialogDescription>{kind === 'delete' ? 'This permanently deletes all your profiles, addons, lists, channels, settings and watch history. Download your data first if you want a copy.' : 'Use at least 8 characters. Your other devices will be signed out, and API keys and connected apps will lose access.'}</DialogDescription></DialogHeader>
    <form id={kind === 'delete' ? 'delete-account' : 'change-password'} method="post" className="relative grid gap-4" onSubmit={event => { event.preventDefault(); submit.mutate() }}>
      {/* Tells password managers whose password this is. */}
      <input type="email" name="username" autoComplete="username" aria-hidden="true" tabIndex={-1} readOnly value={email} className="sr-only" />
      {kind === 'delete' ? <label className="grid gap-2 text-sm">{`Enter ${email} to confirm`}<Input {...notALogin} required name="confirmation" inputMode="email" autoCapitalize="none" spellCheck={false} value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label> : null}
      {password('current-password', 'Current password', current, setCurrent, { autoComplete: 'current-password' })}
      {kind === 'password' ? password('new-password', 'New password', next, setNext, newPassword) : null}
      {submit.error ? <p role="alert" className="text-sm text-destructive">{submit.error.message}</p> : null}
      <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="secondary" disabled={submit.isPending} onClick={onClose}>Cancel</Button><Button type="submit" variant={kind === 'delete' ? 'destructive' : 'default'} disabled={submit.isPending || kind === 'delete' && confirmation.trim().toLowerCase() !== email.toLowerCase()}>{submit.isPending ? 'Working…' : kind === 'delete' ? 'Delete account permanently' : 'Change password'}</Button></div>
    </form>
  </ReturnFocusDialogContent></Dialog>
}
