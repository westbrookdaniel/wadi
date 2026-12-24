import { useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bookmark, ChevronDown, Clock, Puzzle } from 'lucide-react'
import { addonsQuery, profilesQuery } from '@/api/queries'
import { AddonAvatar } from '@/components/addon-avatar'
import { Button } from '@/components/ui/button'
import { desktopBridge } from '@/lib/desktop'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/app-store'
import { ProfileAvatar } from '../../app-shell/profile-avatar'
import { Switch } from '../controls'
import { StremioTile } from './import-menu'
import { nothingSent, sendPart, type StremioPart } from './send-import'
import { readExport, type StremioExport } from './stremio-export'
import { FilePicker, Row, Sending, TransferDialog } from './transfer'
import { useFileDrop, useSending, wideButton } from './use-transfer'

/** Where its account page has "Export user data". */
const STREMIO_SETTINGS = 'https://web.stremio.com/#/settings/account'
const parts = [['addons', 'Addons', Puzzle], ['library', 'Library', Bookmark], ['history', 'Watch history', Clock]] as const

export function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return <TransferDialog open={open} onClose={onClose} tile={<StremioTile />} title="Import from Stremio" opener='[data-setting="import-addons"] button'>{props => <StremioImport {...props} onClose={onClose} />}</TransferDialog>
}

function StremioImport({ phone, onBusy, onClose }: { phone: boolean; onBusy: (busy: boolean) => void; onClose: () => void }) {
  const [found, setFound] = useState<StremioExport | null>(null), sending = useSending(parts, sendPart, onBusy)
  if (sending.job) return <Sending parts={parts} sending={sending} job={sending.job} onClose={onClose} />
  if (found) return <Review found={found} onImport={(plan, profileId) => sending.start({ ...plan, profileId }, nothingSent())} />
  return <Guide phone={phone} onRead={setFound} />
}

function Step({ number, label, children }: { number: number; label: string; children: ReactNode }) {
  return <li className="flex min-h-14 items-center gap-3.5"><span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-sm font-semibold">{number}</span><span className="min-w-0 flex-1 font-medium">{label}</span>{children}</li>
}

function Guide({ phone, onRead }: { phone: boolean; onRead: (found: StremioExport) => void }) {
  const client = useQueryClient()
  const read = async (text: string) => {
    const found = readExport(text, await client.ensureQueryData(addonsQuery()))
    if (!found) return 'That isn’t a Stremio export.'
    if (!Object.values(found).some(items => items.length)) return 'There’s nothing to import in that file.'
    onRead(found)
  }
  return <>
    <ol className="m-0 list-none p-0">
      <Step number={1} label="Open Stremio’s settings"><Button asChild variant="secondary" className="h-[38px] rounded-[10px] px-3.5"><a href={STREMIO_SETTINGS} target="_blank" rel="noreferrer" aria-label="Open Stremio’s settings" onClick={event => { const desktop = desktopBridge(); if (desktop) { event.preventDefault(); void desktop.openExternal(STREMIO_SETTINGS) } }}>Open</a></Button></Step>
      {/* A small picture of the row to look for in Stremio. */}
      <Step number={2} label="Export user data"><span aria-hidden="true" className="pointer-events-none flex h-8 items-center gap-2 rounded-md border border-border pr-1.5 pl-2 select-none"><span className="grid gap-1 *:h-[3px] *:rounded-full *:bg-foreground/20"><span className="w-7" /><span className="w-4" /></span><span className="rounded-[4px] bg-[#7b5bf5] px-1.5 text-[9px] leading-4 font-semibold text-white">Export</span></span></Step>
    </ol>
    <FilePicker phone={phone} name="stremioExport.json" kind="a Stremio export" read={read} />
  </>
}

function Review({ found, onImport }: { found: StremioExport; onImport: (plan: StremioExport, profileId: string) => void }) {
  useFileDrop()
  const profiles = useQuery(profilesQuery()).data ?? [], active = useAppStore(state => state.activeProfileId)
  const [off, setOff] = useState<StremioPart[]>([]), [chosen, setChosen] = useState<string | null>(null)
  const profile = profiles.find(({ id }) => id === (chosen ?? active)) ?? profiles[0]
  const plan = { ...found, addons: found.addons.filter(addon => !addon.installed) }
  const on = (part: StremioPart) => plan[part].length > 0 && !off.includes(part)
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
