import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bookmark, Check, ChevronDown, Clock, FileUp, LoaderCircle, Puzzle, type LucideIcon } from 'lucide-react'
import { markLibraryChanged } from '@/api/known-titles'
import { addonsQuery, profilesQuery } from '@/api/queries'
import { AddonAvatar } from '@/components/addon-avatar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogTitle, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { useIsPhone } from '@/hooks/use-media-query'
import { desktopBridge } from '@/lib/desktop'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/app-store'
import { ProfileAvatar } from '../../app-shell/profile-avatar'
import { ActionButton, Switch } from '../controls'
import { failure } from '../addon-failure'
import { StremioTile } from './import-menu'
import { nothingSent, problemText, sendAddons, sendPart, type FailedAddon, type Part } from './send-import'
import { MAX_FILE_BYTES, readExport, type StremioExport } from './stremio-export'

/** Where its account page has "Export user data". */
const STREMIO_SETTINGS = 'https://web.stremio.com/#/settings/account'
const parts = [['addons', 'Addons', Puzzle], ['library', 'Library', Bookmark], ['history', 'Watch history', Clock]] as const satisfies readonly (readonly [Part, string, LucideIcon])[]
const wideButton = 'h-[50px] w-full rounded-xl text-base font-semibold'

export function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const phone = useIsPhone(), [busy, setBusy] = useState(false)
  // A stray click must not stop an import. The close button does.
  return <Dialog open={open} onOpenChange={next => { if (!next) onClose() }}>
    <ReturnFocusDialogContent sheet={phone} showCloseButton aria-describedby={undefined} onOpenAutoFocus={event => { event.preventDefault(); (event.currentTarget as HTMLElement).focus() }}
      // The box it was opened from goes when the first addons arrive. The same button is then at the top.
      onCloseAutoFocus={event => { event.preventDefault(); document.querySelector<HTMLElement>('[data-setting="import-addons"] button')?.focus() }}
      onInteractOutside={event => { if (busy) event.preventDefault() }} className={cn('grid-cols-[minmax(0,1fr)] gap-4 text-base *:data-[slot=dialog-close]:top-6 *:data-[slot=dialog-close]:right-5', phone ? '*:data-[slot=dialog-close]:top-10' : 'rounded-[22px] sm:max-w-[520px]')}>
      <DialogTitle className="flex items-center gap-3 pr-8 text-[22px] font-semibold tracking-[-0.025em]"><StremioTile />Import from Stremio</DialogTitle>
      <StremioImport phone={phone} onBusy={setBusy} onClose={onClose} />
    </ReturnFocusDialogContent>
  </Dialog>
}

function StremioImport({ phone, onBusy, onClose }: { phone: boolean; onBusy: (busy: boolean) => void; onClose: () => void }) {
  const [found, setFound] = useState<StremioExport | null>(null), sending = useSending(onBusy)
  if (sending.plan) return <Importing sending={sending} plan={sending.plan} onClose={onClose} />
  if (found) return <Review found={found} onImport={sending.start} />
  return <Guide phone={phone} onRead={setFound} />
}

/** Sends a plan part by part, and stops when the dialog goes. */
function useSending(onBusy: (busy: boolean) => void) {
  const client = useQueryClient(), stop = useRef<AbortController | null>(null)
  const [job, setJob] = useState<{ plan: StremioExport; profileId: string } | null>(null)
  const [progress, setProgress] = useState(nothingSent), [problem, setProblem] = useState<string | null>(null), [retrying, setRetrying] = useState<string[]>([])
  useEffect(() => () => stop.current?.abort(), [])
  const refresh = () => { markLibraryChanged(); void client.invalidateQueries() }

  const run = async (plan: StremioExport, profileId: string, from = progress) => {
    const { signal } = stop.current = new AbortController()
    setJob({ plan, profileId }); setProblem(null); onBusy(true)
    try {
      let now = from
      for (const [part] of parts) while (now.sent[part] < plan[part].length) {
        now = await sendPart(part, plan, now, { profileId, signal })
        signal.throwIfAborted()
        setProgress(now)
      }
    } catch (error) { if (!signal.aborted) setProblem(problemText(error)) }
    onBusy(false); refresh()
  }
  const retry = async ({ addon }: FailedAddon) => {
    if (!job) return
    setRetrying(urls => [...urls, addon.url])
    const [failed] = await sendAddons([addon], { profileId: job.profileId, signal: AbortSignal.timeout(30_000) }).catch((error: unknown) => [{ addon, error: problemText(error) }])
    setProgress(value => ({ ...value, failed: value.failed.flatMap(item => item.addon.url === addon.url ? failed ?? [] : item) }))
    setRetrying(urls => urls.filter(url => url !== addon.url))
    if (!failed) refresh()
  }
  return { plan: job?.plan, progress, problem, retrying, retry, start: (plan: StremioExport, profileId: string) => void run(plan, profileId), resume: () => { if (job) void run(job.plan, job.profileId) } }
}

/** Takes files let go anywhere in the window. Beside the dialog, or later on, one would open in place of Wadi. */
function useFileDrop(onFile?: (file: File | undefined) => void) {
  const [over, setOver] = useState(false), wanted = Boolean(onFile)
  const dropped = useEffectEvent((file: File | undefined) => onFile?.(file))
  useEffect(() => {
    const events = new AbortController(), on = (type: 'dragover' | 'dragleave' | 'drop', run: (event: DragEvent, data: DataTransfer) => void) => window.addEventListener(type, event => { if (event.dataTransfer?.types.includes('Files')) run(event, event.dataTransfer) }, events)
    on('dragover', (event, data) => { event.preventDefault(); if (wanted) setOver(true); else data.dropEffect = 'none' })
    on('dragleave', event => { if (!event.relatedTarget) setOver(false) })
    on('drop', (event, data) => { event.preventDefault(); setOver(false); dropped(data.files[0]) })
    return () => events.abort()
  }, [wanted])
  return over
}

function Step({ number, label, children }: { number: number; label: string; children: ReactNode }) {
  return <li className="flex min-h-14 items-center gap-3.5"><span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-sm font-semibold">{number}</span><span className="min-w-0 flex-1 font-medium">{label}</span>{children}</li>
}

function Guide({ phone, onRead }: { phone: boolean; onRead: (found: StremioExport) => void }) {
  const client = useQueryClient()
  const [reading, setReading] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const read = async (file: File | undefined) => {
    if (!file || reading) return
    setProblem(null)
    if (file.size > MAX_FILE_BYTES) return setProblem('That file is too big to be a Stremio export.')
    setReading(true)
    try {
      const [text, installed] = await Promise.all([file.text(), client.ensureQueryData(addonsQuery())])
      const found = readExport(text, installed)
      if (found && Object.values(found).some(items => items.length)) return onRead(found)
      setProblem(found ? 'There’s nothing to import in that file.' : 'That isn’t a Stremio export.')
    } catch { setProblem('Couldn’t read that file. Please try again.') }
    setReading(false)
  }
  const over = useFileDrop(file => void read(file))
  const input = <input type="file" accept=".json,application/json" className="sr-only" disabled={reading} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void read(file) }} />
  const error = problem ? <p role="alert" className="text-sm font-normal text-destructive">{problem}</p> : null
  return <>
    <ol className="m-0 list-none p-0">
      <Step number={1} label="Open Stremio’s settings"><Button asChild variant="secondary" className="h-[38px] rounded-[10px] px-3.5"><a href={STREMIO_SETTINGS} target="_blank" rel="noreferrer" aria-label="Open Stremio’s settings" onClick={event => { const desktop = desktopBridge(); if (desktop) { event.preventDefault(); void desktop.openExternal(STREMIO_SETTINGS) } }}>Open</a></Button></Step>
      {/* A small picture of the row to look for in Stremio. */}
      <Step number={2} label="Export user data"><span aria-hidden="true" className="pointer-events-none flex h-8 items-center gap-2 rounded-md border border-border pr-1.5 pl-2 select-none"><span className="grid gap-1 *:h-[3px] *:rounded-full *:bg-foreground/20"><span className="w-7" /><span className="w-4" /></span><span className="rounded-[4px] bg-[#7b5bf5] px-1.5 text-[9px] leading-4 font-semibold text-white">Export</span></span></Step>
    </ol>
    {phone ? <><label className={cn(wideButton, 'grid cursor-pointer place-items-center bg-primary text-primary-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring', reading && 'opacity-60')}>{input}{reading ? <LoaderCircle className="animate-spin" aria-label="Reading" /> : 'Choose the file'}</label>{error}</>
      : <label data-over={over || undefined} className="grid min-h-[148px] cursor-pointer place-items-center content-center gap-2.5 rounded-2xl border-2 border-dashed border-foreground/20 p-4 text-center font-medium transition-colors has-focus-visible:border-ring hover:border-foreground/35 data-over:border-primary data-over:bg-primary/10">
        {input}{reading ? <LoaderCircle className="size-[26px] animate-spin text-primary-text" aria-label="Reading" /> : <FileUp className="size-[26px] text-primary-text" aria-hidden="true" />}
        <span>Drop stremioExport.json or <span className="text-primary-text">choose it</span></span>{error}
      </label>}
  </>
}

function Row({ icon: Icon, label, count, children, below }: { icon: LucideIcon; label: string; count: string; children?: ReactNode; below?: ReactNode }) {
  return <li className="border-t border-border"><div className="flex min-h-[54px] items-center gap-3.5 px-1"><Icon className="size-[22px] shrink-0 text-foreground/75" aria-hidden="true" /><span className="min-w-0 flex-1 text-[17px] font-medium">{label}</span><span className="text-muted-foreground tabular-nums">{count}</span>{children}</div>{below}</li>
}

function Review({ found, onImport }: { found: StremioExport; onImport: (plan: StremioExport, profileId: string) => void }) {
  useFileDrop()
  const profiles = useQuery(profilesQuery()).data ?? [], active = useAppStore(state => state.activeProfileId)
  const [off, setOff] = useState<Part[]>([]), [chosen, setChosen] = useState<string | null>(null)
  const profile = profiles.find(({ id }) => id === (chosen ?? active)) ?? profiles[0]
  const plan = { ...found, addons: found.addons.filter(addon => !addon.installed) }
  const on = (part: Part) => plan[part].length > 0 && !off.includes(part)
  const wanted = parts.filter(([part]) => on(part))
  return <>
    <ul className="m-0 list-none p-0">
      {parts.map(([part, label, icon]) => found[part].length ? <Row key={part} icon={icon} label={label} count={`${plan[part].length.toLocaleString()}${part === 'addons' ? ' new' : ''}`}
        below={part === 'addons' ? <ul aria-label="Addons in the file" className="m-0 flex list-none flex-wrap gap-[7px] p-0 pr-1 pb-3.5 pl-[41px]">{[...found.addons].sort((a, b) => Number(a.installed) - Number(b.installed)).map(addon => <li key={addon.url} title={addon.name} className={cn(addon.installed && 'opacity-30')}>
          <AddonAvatar manifest={addon.manifest} sourceUrl={addon.url} fallback={addon.name} className="size-[34px] rounded-[9px] text-[14.5px]" /><span className="sr-only">{addon.name}{addon.installed ? ', already added' : ''}</span></li>)}</ul> : null}>
        <Switch label={label} checked={on(part)} disabled={!plan[part].length} onChange={next => setOff(next ? off.filter(item => item !== part) : [...off, part])} />
      </Row> : null)}
    </ul>
    <div className="relative -mt-2 flex items-center gap-3 rounded-lg border-t border-border px-1 pt-4 pb-1 font-medium focus-within:outline-2 focus-within:outline-ring">
      <span aria-hidden="true">For</span>
      {profile ? <><ProfileAvatar name={profile.name} avatarKey={profile.avatar_key} themeColor={profile.theme_color} className="size-7 border-0 text-sm shadow-none" /><span aria-hidden={profiles.length > 1} className="min-w-0 flex-1 truncate">{profile.name}</span></> : null}
      {profiles.length > 1 ? <><ChevronDown className="size-5 text-muted-foreground" aria-hidden="true" />
        <select aria-label="For" value={profile?.id} onChange={event => setChosen(event.target.value)} className="absolute inset-0 size-full cursor-pointer appearance-none text-base opacity-0">{profiles.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></> : null}
    </div>
    <Button type="button" className={wideButton} disabled={!wanted.length || !profile} onClick={() => { if (profile) onImport({ addons: [], library: [], history: [], ...Object.fromEntries(wanted.map(([part]) => [part, plan[part]])) }, profile.id) }}>Import</Button>
  </>
}

function Importing({ sending: { progress, problem, retrying, retry, resume }, plan, onClose }: { sending: ReturnType<typeof useSending>; plan: StremioExport; onClose: () => void }) {
  useFileDrop()
  const wanted = parts.filter(([part]) => plan[part].length)
  const current = wanted.find(([part]) => progress.sent[part] < plan[part].length)?.[0]
  const missed = { addons: progress.failed.length, library: 0, history: progress.missed }
  return <>
    <ul className="m-0 list-none p-0">
      {wanted.map(([part, label, icon]) => {
        const total = plan[part].length, sent = progress.sent[part], working = part === current && !problem, done = sent === total
        const reached = done ? total - missed[part] : sent, count = sent && reached < total ? `${reached.toLocaleString()} of ${total.toLocaleString()}` : total.toLocaleString()
        return <Row key={part} icon={icon} label={label} count={count} below={<>
          {part === 'addons' ? progress.failed.map(item => <div key={item.addon.url} className="ml-[41px] flex min-h-16 items-center gap-3.5 border-t border-border py-2">
            <AddonAvatar manifest={item.addon.manifest} sourceUrl={item.addon.url} fallback={item.addon.name} className="size-[42px] rounded-[11px] text-lg" />
            <div className="min-w-0 flex-1"><p className="truncate font-medium" title={item.addon.name}>{item.addon.name}</p><p className="text-[13.5px] text-destructive">{failure(item.error)}</p></div>
            <ActionButton aria-label={`Try ${item.addon.name} again`} disabled={Boolean(current && !problem) || retrying.includes(item.addon.url)} onClick={() => void retry(item)}>{retrying.includes(item.addon.url) ? 'Trying…' : 'Try again'}</ActionButton>
          </div>) : null}
          {part === current && problem ? <div role="alert" className="flex items-center gap-3 pb-3 pl-[41px]"><p className="min-w-0 flex-1 text-sm text-destructive">{problem}</p><ActionButton onClick={resume}>Try again</ActionButton></div> : null}
        </>}>
          <span className="grid w-6 place-items-center">{working ? <LoaderCircle className="size-5 animate-spin text-primary-text" aria-hidden="true" /> : done ? <Check className="size-5 text-emerald-700 dark:text-emerald-400" aria-label="Done" /> : null}</span>
        </Row>
      })}
    </ul>
    {current ? <div role="progressbar" aria-label={parts.find(([part]) => part === current)![1]} aria-valuemin={0} aria-valuemax={plan[current].length} aria-valuenow={progress.sent[current]} className="-mt-2 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${progress.sent[current] / plan[current].length * 100}%` }} /></div>
      : <Button type="button" autoFocus className={wideButton} onClick={onClose}>Done</Button>}
  </>
}
