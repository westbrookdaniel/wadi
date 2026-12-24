import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bookmark, Play, Puzzle, SlidersHorizontal, Tv, UserRound } from 'lucide-react'
import { apiRequest } from '@/api/client'
import { addonsQuery, profilesQuery } from '@/api/queries'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { matchNamed } from '../../../../shared/profiles.js'
import { Switch } from '../controls'
import { WadiTile } from './import-menu'
import { planRestore, sendRestore, settingsAgain, type RestorePart } from './send-restore'
import { FilePicker, Row, Sending, TransferDialog } from './transfer'
import { counted, useFileDrop, useSending, wideButton } from './use-transfer'
import { readWadiExport, type WadiExport } from './wadi-export'

const Watched = ({ className }: { className?: string }) => <Play aria-hidden="true" className={cn('fill-current', className)} />
/** In the order they are sent: Home and channels show lists, and Home shows addons. */
const parts = [['profiles', 'Profiles', UserRound], ['lists', 'Lists', Bookmark], ['history', 'Watch history', Watched], ['channels', 'Channels', Tv], ['addons', 'Addons', Puzzle], ['settings', 'Settings', SlidersHorizontal]] as const

/** `opener` finds the button it was opened with. */
export function RestoreDialog({ open, onClose, opener }: { open: boolean; onClose: () => void; opener: string }) {
  return <TransferDialog open={open} onClose={onClose} tile={<WadiTile className="size-9 rounded-[10px]" />} title="Restore from Wadi" opener={opener}>{props => <Restore {...props} onClose={onClose} />}</TransferDialog>
}

function Restore({ phone, onBusy, onClose }: { phone: boolean; onBusy: (busy: boolean) => void; onClose: () => void }) {
  const client = useQueryClient(), [found, setFound] = useState<{ file: WadiExport; settings: boolean } | null>(null), sending = useSending(parts, sendRestore, onBusy, settingsAgain)
  const read = async (text: string) => {
    const [installed, { settings }] = await Promise.all([client.ensureQueryData(addonsQuery()), apiRequest<{ settings: boolean }>('/api/restore'), client.ensureQueryData(profilesQuery())])
    const file = readWadiExport(text, installed)
    if (!file) return 'That isn’t a Wadi download.'
    if (file === 'newer') return 'That file is from another version of Wadi.'
    if (!file.profiles.length && !file.addons.length) return 'There’s nothing to restore in that file.'
    setFound({ file, settings })
  }
  if (sending.job) return <Sending parts={parts} sending={sending} job={sending.job} uncounted="settings" onClose={onClose} />
  if (found) return <Review found={found.file} hasSettings={found.settings} onRestore={({ plan, progress }) => sending.start(plan, progress)} />
  return <FilePicker phone={phone} name="wadi-account.json" kind="a Wadi download" read={read} />
}

function Review({ found, hasSettings, onRestore }: { found: WadiExport; hasSettings: boolean; onRestore: (job: ReturnType<typeof planRestore>) => void }) {
  useFileDrop()
  const profiles = useQuery(profilesQuery()).data ?? []
  // Settings that are here would be replaced, so that takes a choice.
  const [off, setOff] = useState<RestorePart[]>(hasSettings ? ['settings'] : [])
  const here = Object.fromEntries(matchNamed(found.profiles, profiles).flatMap((id, index) => id ? [[found.profiles[index].id, id]] : []))
  const all = { ...found, profiles: found.people }
  // Everything else belongs to a profile. Without new ones there is only what goes to those already here.
  const newProfiles = found.profiles.length - Object.keys(here).length, creates = newProfiles > 0 && !off.includes('profiles')
  const { plan } = planRestore(found, here, part => part !== 'profiles' || creates)
  const possible = (part: RestorePart) => part === 'profiles' ? newProfiles > 0 : plan[part].length > 0
  const on = (part: RestorePart) => possible(part) && !off.includes(part)
  const count = (part: RestorePart) => {
    if (part === 'settings') return ''
    if (part === 'profiles') return newProfiles && newProfiles < found.profiles.length ? `${newProfiles} new` : String(found.profiles.length)
    return part === 'addons' ? `${plan.addons.length} new` : counted(possible(part) ? plan[part] : all[part]).toLocaleString()
  }
  return <>
    <ul className="m-0 list-none p-0">
      {parts.map(([part, label, icon]) => all[part].length ? <Row key={part} icon={icon} label={label} count={count(part)}>
        <Switch label={label} checked={on(part)} disabled={!possible(part)} onChange={next => setOff(next ? off.filter(item => item !== part) : [...off, part])} />
      </Row> : null)}
    </ul>
    <Button type="button" className={wideButton} disabled={!parts.some(([part]) => on(part))} onClick={() => onRestore(planRestore(found, here, on))}>Restore</Button>
  </>
}
