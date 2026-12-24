import { useMemo, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Info, Settings2, X } from 'lucide-react'
import { z } from 'zod'
import { addonsQuery, checkAddon, configureAddon, deleteAddon, installAddon, previewAddon, queryKeys, refreshAddonContent, reorderAddons } from '@/api/queries'
import type { AddonManifest, AddonPreview, AddonRecord } from '@/api/types'
import { AddonAvatar } from '@/components/addon-avatar'
import { useDialogManager } from '@/components/dialogs'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast-context'
import { useAutosave } from '@/lib/autosave'
import { failure } from './addon-failure'
import { ActionButton, LoadError, PageHeader, Section, Setting, SettingsLoading } from './controls'
import { ImportDialog } from './import/import-dialog'
import { ImportMenu } from './import/import-menu'
import { OptionsMenu } from './options-menu'
import { SortableList, SortableRow, moveOptions } from './sortable'

const text = (value: unknown) => typeof value === 'string' && value.trim() ? value : null
const names = (values: unknown[] | undefined) => (values ?? []).flatMap(value => typeof value === 'string' ? [value] : value && typeof value === 'object' && 'name' in value && typeof value.name === 'string' ? [value.name] : [])
const avatar = 'size-[42px] rounded-[11px] text-lg font-semibold'
const resourceNames: Record<string, string> = { stream: 'Sources', catalog: 'Catalogs', meta: 'Details', subtitles: 'Subtitles', addon_catalog: 'Addon lists' }

/** What the addon gives you, in plain words. */
function offers(manifest: AddonManifest) {
  const kinds = [...new Set(names(manifest.resources).map(name => resourceNames[name] ?? name))]
  if (manifest.catalogs?.length && !kinds.includes('Catalogs')) kinds.push('Catalogs')
  return kinds.map((kind, index) => index ? kind.toLowerCase() : kind).join(', ') || 'Nothing listed'
}
/** Titles, ids, links, types and catalog names all count. */
function matches(addon: AddonRecord, search: string) {
  const { manifest } = addon
  return [manifest.name, manifest.description, manifest.version, manifest.id, addon.source_url, addon.transport, offers(manifest), ...(manifest.types ?? []), ...names(manifest.resources), ...(manifest.catalogs ?? []).flatMap(catalog => [catalog.name, catalog.id])]
    .some(value => String(value ?? '').toLowerCase().includes(search))
}

export function AddonSettings() {
  const query = useQuery(addonsQuery()), [importing, setImporting] = useState(false)
  const importMenu = <ImportMenu onStremio={() => setImporting(true)} />
  return <>
    <PageHeader title="Addons" action={<Setting id="import-addons">{importMenu}</Setting>} />
    <AddAddon />
    {query.data ? <InstalledAddons addons={query.data} importMenu={importMenu} /> : query.isError ? <LoadError onRetry={() => void query.refetch()}>Couldn’t load your addons.</LoadError> : <SettingsLoading rows={4} />}
    <ImportDialog open={importing} onClose={() => setImporting(false)} />
  </>
}

function useRefreshAddons() {
  const client = useQueryClient()
  return () => refreshAddonContent(client)
}

function AddAddon() {
  const refresh = useRefreshAddons()
  const [url, setUrl] = useState(''), [invalid, setInvalid] = useState(false), [preview, setPreview] = useState<AddonPreview | null>(null)
  const look = useMutation({ mutationFn: previewAddon, onSuccess: setPreview })
  const install = useMutation({ mutationFn: installAddon, onSuccess: async () => {
    toast({ title: preview?.installed_addon_id ? 'Addon updated' : 'Addon added' })
    setPreview(null); setUrl('')
    await refresh()
  } })
  const error = invalid ? 'Enter the full link to the addon, starting with https://' : (look.error ?? install.error)?.message
  return <Setting id="add-addon" className="mb-7">
    <form noValidate className="flex gap-2" onSubmit={event => {
      event.preventDefault()
      const valid = z.url().safeParse(url.trim()).success
      setInvalid(!valid); setPreview(null); look.reset(); install.reset()
      if (valid) look.mutate(url.trim())
    }}>
      <Input type="url" aria-label="Addon link" placeholder="Paste an addon link" value={url} aria-invalid={error ? true : undefined} aria-describedby="addon-help" onChange={event => { setUrl(event.target.value); setInvalid(false); setPreview(null) }} className="h-12 flex-1 rounded-[13px] border-transparent bg-muted px-4 md:text-[15px]" />
      <Button type="submit" className="h-12 rounded-[13px] px-5" disabled={look.isPending}>{look.isPending ? 'Checking…' : 'Add'}</Button>
    </form>
    <p id="addon-help" className="pt-2.5 text-sm text-muted-foreground">Works with Stremio addons. Everyone on this account shares them. What you get depends on the addon.</p>
    {error ? <p role="alert" className="pt-2 text-sm text-destructive">{error}</p> : null}
    {preview ? <div role="group" aria-label="Addon to add" className="mt-4 grid gap-3 rounded-2xl border border-border p-5">
      <div className="flex min-w-0 items-center gap-3.5"><AddonAvatar manifest={preview.manifest} sourceUrl={preview.source_url} fallback={preview.manifest.name ?? preview.source_url} className={avatar} /><div className="min-w-0"><p className="font-medium [overflow-wrap:anywhere]">{preview.manifest.name ?? preview.source_url}</p><p className="text-[13px] text-muted-foreground">{offers(preview.manifest)}</p></div></div>
      <AddonFacts manifest={preview.manifest} source={preview.source_url} />
      <div className="flex flex-wrap gap-2"><Button type="button" className="rounded-[11px]" disabled={install.isPending} onClick={() => install.mutate(preview.source_url)}>{preview.installed_addon_id ? 'Update addon' : 'Add addon'}</Button><ActionButton className="h-10" onClick={() => setPreview(null)}>Cancel</ActionButton></div>
    </div> : null}
  </Setting>
}
function AddonFacts({ manifest, source }: { manifest: AddonManifest; source: string }) {
  return <div className="grid gap-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
    {text(manifest.description) ? <p className="line-clamp-6">{manifest.description}</p> : null}
    <p>Version {text(manifest.version) ?? 'unknown'}</p>
    <p>For {manifest.types?.length ? manifest.types.join(', ') : 'no types listed'}</p>
    <p>{source}</p>
  </div>
}

function InstalledAddons({ addons, importMenu }: { addons: AddonRecord[]; importMenu: ReactNode }) {
  const client = useQueryClient(), refresh = useRefreshAddons(), key = queryKeys.addons
  const [search, setSearch] = useState('')
  const [asking, setAsking] = useState<{ kind: 'remove' | 'details'; addon: AddonRecord } | null>(null)
  const { value: order, change } = useAutosave(JSON.stringify(['addon-order', key]), useMemo(() => addons.map(addon => addon.id), [addons]), async ids => {
    // An addon can come or go while the new order waits; the server wants exactly the current ones.
    const current = (client.getQueryData<AddonRecord[]>(key) ?? addons).map(addon => addon.id)
    await client.cancelQueries({ queryKey: key })
    const { items } = await reorderAddons([...ids.filter(id => current.includes(id)), ...current.filter(id => !ids.includes(id))])
    await client.cancelQueries({ queryKey: key })
    client.setQueryData(key, items)
    void refreshAddonContent(client)
    return items.map(addon => addon.id)
  })
  const remove = useMutation({ mutationFn: deleteAddon, onSuccess: async () => { setAsking(null); toast({ title: 'Addon removed' }); await refresh() } })
  const ids = [...order.filter(id => addons.some(addon => addon.id === id)), ...addons.map(addon => addon.id).filter(id => !order.includes(id))]
  const needle = search.trim().toLowerCase()
  const shown = ids.flatMap(id => addons.filter(addon => addon.id === id && (!needle || matches(addon, needle))))
  const reorder = (next: string[]) => change('order', () => next)
  const name = asking?.addon.manifest.name ?? asking?.addon.source_url

  if (!addons.length) return <Setting id="installed-addons" aria-label="Your addons" className="rounded-2xl bg-muted/60 px-6 py-10 text-center"><p className="font-medium">No addons yet</p><p className="mx-auto max-w-sm pt-1 text-sm text-muted-foreground">Addons bring in catalogs, details, sources and subtitles. Paste a link above to add your first one.</p><div className="pt-5">{importMenu}</div></Setting>
  return <Section id="installed-addons">
    {addons.length > 5 ? <div data-setting="search-addons" className="pb-3"><Input type="search" aria-label="Search your addons" placeholder="Search your addons" value={search} onChange={event => setSearch(event.target.value)} className="h-11 rounded-xl border-transparent bg-muted px-4" /></div> : null}
    <div className="border-y border-border">
      <SortableList label="Your addons" ids={ids} onReorder={reorder}>
        {shown.map(addon => <AddonRow key={addon.id} addon={addon} ids={ids} reorder={reorder} locked={Boolean(needle)} ask={kind => { remove.reset(); setAsking({ kind, addon }) }} />)}
      </SortableList>
      {shown.length ? null : <p className="py-8 text-center text-muted-foreground">No addons match “{search.trim()}”.</p>}
    </div>
    <p className="pt-3 text-sm text-muted-foreground">{needle ? 'Clear the search to change the order.' : 'The order decides whose catalogs and sources come first.'}</p>
    <Dialog open={asking !== null} onOpenChange={open => { if (!open && !remove.isPending) setAsking(null) }}>
      <ReturnFocusDialogContent className="sm:max-w-lg">{asking?.kind === 'details' ? <>
        <DialogHeader><DialogTitle className="[overflow-wrap:anywhere]">{name}</DialogTitle><DialogDescription>{offers(asking.addon.manifest)}</DialogDescription></DialogHeader>
        <AddonFacts manifest={asking.addon.manifest} source={asking.addon.source_url} />
        {asking.addon.last_error && asking.addon.last_failed_at ? <p className="text-sm text-destructive">{asking.addon.last_error} ({new Date(asking.addon.last_failed_at).toLocaleString()})</p> : null}
      </> : <>
        <DialogHeader><DialogTitle className="[overflow-wrap:anywhere]">Remove {name}?</DialogTitle><DialogDescription>Its catalogs and sources disappear for everyone on this account. Its set-up is deleted too, so you’ll need the link to add it again.</DialogDescription></DialogHeader>
        {remove.error ? <p role="alert" className="text-sm text-destructive">{remove.error.message}</p> : null}
        <DialogFooter><Button variant="secondary" type="button" disabled={remove.isPending} onClick={() => setAsking(null)}>Cancel</Button><Button variant="destructive" type="button" disabled={remove.isPending || !asking} onClick={() => { if (asking) remove.mutate(asking.addon.id) }}>Remove addon</Button></DialogFooter>
      </>}</ReturnFocusDialogContent>
    </Dialog>
  </Section>
}

function AddonRow({ addon, ids, reorder, locked, ask }: { addon: AddonRecord; ids: string[]; reorder: (ids: string[]) => void; locked: boolean; ask: (kind: 'remove' | 'details') => void }) {
  const { openDialog } = useDialogManager(), refresh = useRefreshAddons()
  const title = addon.manifest.name ?? addon.source_url
  const configure = useMutation({ mutationFn: (config: Record<string, unknown>) => configureAddon(addon.id, config), onSuccess: async () => { toast({ title: 'Saved' }); await refresh() }, onError: () => toast({ title: 'Couldn’t save the addon’s set-up. Please try again.', tone: 'error' }) })
  const check = useMutation({ mutationFn: () => checkAddon(addon.id), onSuccess: async result => {
    toast(result.last_failed_at ? { title: `${title} still isn’t working.`, tone: 'error' } : { title: `${title} answered` })
    await refresh()
  }, onError: () => toast({ title: 'Couldn’t check that addon. Please try again.', tone: 'error' }) })
  const copy = async () => {
    try { await navigator.clipboard.writeText(addon.source_url); toast({ title: 'Link copied' }) }
    catch { toast({ title: 'Couldn’t copy the link. Check your clipboard permissions.', tone: 'error' }) }
  }
  const setUp = async () => { const result = await openDialog('addonConfigure', { addon }); if (result.action === 'save') configure.mutate(result.config) }
  return <SortableRow id={addon.id} title={title} disabled={locked} className="min-h-[76px] py-3">
    <AddonAvatar manifest={addon.manifest} sourceUrl={addon.source_url} fallback={title} className={avatar} />
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
      {/* On a narrow phone the button goes under the name instead of squeezing it. */}
      <div className="min-w-28 flex-1"><p className="truncate font-medium" title={title}>{title}</p>
        {addon.last_failed_at ? <p className="text-[13px] text-destructive">{failure(addon.last_error, true)}</p> : <p className="truncate text-[13px] text-muted-foreground">{offers(addon.manifest)}</p>}</div>
      {addon.last_failed_at ? <span data-setting="addon-problems"><ActionButton aria-label={`Try ${title} again`} disabled={check.isPending} onClick={() => check.mutate()}>{check.isPending ? 'Trying…' : 'Try again'}</ActionButton></span> : null}
    </div>
    <span data-setting="addon-options"><OptionsMenu label={`Options for ${title}`} options={[
      ...(addon.manifest.config?.length ? [{ label: 'Set up', icon: Settings2, onSelect: () => void setUp() }] : []),
      { label: 'Copy link', icon: Copy, onSelect: () => void copy() },
      { label: 'Details', icon: Info, onSelect: () => ask('details') },
      ...(locked ? [] : moveOptions(addon.id, ids, reorder)),
      { label: 'Remove', icon: X, danger: true, onSelect: () => ask('remove') },
    ]} /></span>
  </SortableRow>
}