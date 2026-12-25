import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AppWindow, KeyRound, Plus } from 'lucide-react'
import { apiRequest } from '@/api/client'
import { profilesQuery } from '@/api/queries'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { SettingsSelect } from '@/components/ui/settings-select'
import { notALogin } from '@/lib/passwords'
import { useAppStore } from '@/store/app-store'
import { ActionButton, LoadError, Section, Setting, SettingsLoading, Switch } from './controls'
import { useDialogFor } from './settings-target'

type Connection = { id: string; kind: 'api_key' | 'oauth'; name: string; profile_name: string; scopes: string; expires_at: string; last_used_at: string | null }
type Connections = { items: Connection[]; mcp_url: string; api_url: string }

function day(value: string, now: number) {
  const date = new Date(value), today = new Date(now)
  if (date.toDateString() === today.toDateString()) return 'today'
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'long', ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) })
}

export function ConnectedApps() {
  const revision = useAppStore(state => state.authRevision), client = useQueryClient(), queryKey = ['account-integrations', revision]
  const connections = useQuery({ queryKey, queryFn: ({ signal }) => apiRequest<Connections>('/api/account/integrations', { signal }) })
  const [connecting, setConnecting] = useDialogFor(['mcp-url', 'rest-url', 'api-key'])
  const [removing, setRemoving] = useState<Connection | null>(null)
  const revoke = useMutation({ mutationFn: (id: string) => apiRequest(`/api/account/integrations/${id}`, { method: 'DELETE' }), onSuccess: async () => { setRemoving(null); await client.invalidateQueries({ queryKey }) } })
  const now = connections.dataUpdatedAt
  return <Section id="connected-apps" title="Connected apps" action={connections.data ? <ActionButton onClick={() => setConnecting(true)}><Plus aria-hidden="true" />Connect</ActionButton> : null}>
    {connections.isError && !connections.data ? <LoadError onRetry={() => void connections.refetch()}>Couldn’t load your connected apps.</LoadError> : !connections.data ? <SettingsLoading rows={2} />
      : connections.data.items.length ? <ul className="m-0 list-none p-0">{connections.data.items.map(item => {
        const Icon = item.kind === 'oauth' ? AppWindow : KeyRound, ended = Date.parse(item.expires_at) <= now
        return <li key={item.id} className="settings-row flex-nowrap! min-h-[66px] py-3">
          <span className="grid size-[38px] shrink-0 place-items-center rounded-[11px] bg-muted text-muted-foreground"><Icon className="size-[18px]" aria-hidden="true" /></span>
          <div className="min-w-0 flex-1"><p className="truncate font-medium" title={item.name}>{item.name}</p><p className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
            {item.kind === 'oauth' ? 'App' : 'API key'} for {item.profile_name}’s lists, {item.scopes.includes('library:write') ? 'can make changes' : 'read only'}. <span title={item.last_used_at ? new Date(item.last_used_at).toLocaleString() : undefined}>{item.last_used_at ? `Used ${day(item.last_used_at, now)}` : 'Not used yet'}.</span> <span className={ended ? 'text-destructive' : undefined}>{ended ? 'Ended' : 'Ends'} {day(item.expires_at, now)}.</span></p></div>
          <ActionButton aria-label={`Remove ${item.name}`} onClick={() => { revoke.reset(); setRemoving(item) }}>Remove</ActionButton>
        </li>
      })}</ul> : <p className="py-2 text-sm text-muted-foreground">Nothing connected. You can let an app or script use one profile’s lists.</p>}
    {connecting && connections.data ? <ConnectDialog connections={connections.data} onCreated={() => client.invalidateQueries({ queryKey })} onClose={() => setConnecting(false)} /> : null}
    <Dialog open={removing !== null} onOpenChange={open => { if (!open && !revoke.isPending) setRemoving(null) }}><ReturnFocusDialogContent>
      <DialogHeader><DialogTitle className="[overflow-wrap:anywhere]">Remove {removing?.name}?</DialogTitle><DialogDescription>It loses access to Wadi straight away. You can connect it again later.</DialogDescription></DialogHeader>
      {revoke.error ? <p role="alert" className="text-sm text-destructive">{revoke.error.message}</p> : null}
      <DialogFooter><Button variant="secondary" type="button" disabled={revoke.isPending} onClick={() => setRemoving(null)}>Cancel</Button><Button variant="destructive" type="button" disabled={revoke.isPending} onClick={() => { if (removing) revoke.mutate(removing.id) }}>Remove access</Button></DialogFooter>
    </ReturnFocusDialogContent></Dialog>
  </Section>
}

function ConnectDialog({ connections, onCreated, onClose }: { connections: Connections; onCreated: () => void; onClose: () => void }) {
  const profiles = useQuery(profilesQuery())
  const [name, setName] = useState(''), [profile, setProfile] = useState(''), [write, setWrite] = useState(false), [days, setDays] = useState('90')
  // The key is shown once, so it lives only here and never in a cache.
  const [key, setKey] = useState<string | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const create = async () => {
    setBusy(true); setError('')
    try {
      const response = await apiRequest<{ key: string }>('/api/account/integrations', { method: 'POST', body: { name, profile_id: profile, scope: write ? 'library:read library:write' : 'library:read', expires_in_days: Number(days) } })
      setKey(response.key); onCreated()
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not create the key.') }
    finally { setBusy(false) }
  }
  const link = (label: string, value: string) => <label className="grid gap-1.5 font-medium">{label}<Input {...notALogin} readOnly value={value} onFocus={event => event.currentTarget.select()} /></label>
  // Nothing can show it again, so only its buttons close it.
  if (key !== null) return <Dialog open onOpenChange={open => { if (!open) onClose() }}><ReturnFocusDialogContent onInteractOutside={event => event.preventDefault()} onEscapeKeyDown={event => event.preventDefault()}>
    <DialogHeader><DialogTitle>Copy your API key</DialogTitle><DialogDescription>This key is shown only once. Store it securely: anyone with it can use the permissions you selected.</DialogDescription></DialogHeader>
    <textarea {...notALogin} aria-label="New API key" readOnly value={key} className="w-full rounded-lg border border-input bg-background p-3 font-mono text-sm" onFocus={event => event.currentTarget.select()} />
    <Button onClick={onClose}>Done</Button>
  </ReturnFocusDialogContent></Dialog>
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}><ReturnFocusDialogContent className="gap-6 sm:max-w-lg">
    <DialogHeader><DialogTitle>Connect an app</DialogTitle><DialogDescription>Each app or key reaches only the profile you choose, even when you switch profiles in Wadi. To change that later, remove it and connect again.</DialogDescription></DialogHeader>
    <Setting id="mcp-url" className="grid gap-1.5">{link('MCP server URL', connections.mcp_url)}<p className="text-muted-foreground">Add this to an app that supports MCP. Your browser opens Wadi so you can sign in, choose a profile and approve access. It ends after 90 days.</p></Setting>
    <Setting id="api-key" className="border-t border-border pt-5"><form className="grid gap-4" onSubmit={event => { event.preventDefault(); void create() }}>
      <h3 className="text-base font-semibold">Create an API key</h3>
      <label className="grid gap-1.5 font-medium">Key name<Input {...notALogin} required maxLength={100} value={name} onChange={event => setName(event.target.value)} placeholder="My automation" /></label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid content-start gap-1.5 font-medium">Profile<SettingsSelect aria-label="API key profile" value={profile} onValueChange={setProfile} required><option value="" disabled>Choose a profile</option>{profiles.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</SettingsSelect></label>
        <label className="grid content-start gap-1.5 font-medium">Ends after<SettingsSelect aria-label="API key expiry" value={days} onValueChange={setDays}><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option></SettingsSelect></label>
      </div>
      <div className="flex items-center justify-between gap-5"><span><span className="block font-medium">Let it make changes</span><span className="text-muted-foreground">Add and remove saved items, and create lists</span></span><Switch label="Let it make changes" checked={write} onChange={setWrite} /></div>
      <p className="text-xs text-muted-foreground">Every key can read lists and search installed catalogs. Keys cannot change account settings, install addons, play videos or reach other profiles.</p>
      {error || profiles.error ? <p role="alert" className="text-destructive">{error || 'Couldn’t load your profiles.'}</p> : null}
      <Button className="w-fit" type="submit" disabled={busy || !name.trim() || !profiles.data?.some(item => item.id === profile)}>Create key</Button>
    </form></Setting>
    <Setting id="rest-url" className="grid gap-1.5 border-t border-border pt-5">{link('REST API URL', connections.api_url)}<a href="https://github.com/westbrookdaniel/wadi/blob/main/docs/integrations.md" target="_blank" rel="noreferrer" className="w-fit underline underline-offset-4">API documentation and examples ↗</a></Setting>
  </ReturnFocusDialogContent></Dialog>
}
