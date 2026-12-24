import { apiRequest } from '@/api/client'
import type { AddonRecord, ApiListResponse } from '@/api/types'
import { hasAddon } from '../../../../shared/addon-links.js'
import { nextPart, sendNextAddons, type Progress } from './send-import'
import { VERSION, type FileAddon, type Unit, type WadiExport } from './wadi-export'

export type RestorePart = 'profiles' | 'lists' | 'history' | 'channels' | 'addons' | 'settings'
type Ids = Record<string, string>
export type RestorePlan = Record<Exclude<RestorePart, 'addons'>, Unit[]> & { addons: FileAddon[]; /** Every addon of the file, for what refers to them. */ all: FileAddon[] }
/** With what the file's own ids are here, as far as that is known. */
export type RestoreProgress = Progress<RestorePart> & { profiles: Ids; lists: Ids; addons: Ids | null; /** Channels here that one of the file's already is. */ taken: string[] }

const silent = (units: Unit[]) => units.map((unit): Unit => ({ ...unit, quiet: true }))
/** `here` says which profiles of the file are already in this account. */
export function planRestore(found: WadiExport, here: Ids, on: (part: RestorePart) => boolean): { plan: RestorePlan; progress: RestoreProgress } {
  const wanted = (part: 'lists' | 'history' | 'channels' | 'settings') => on(part) ? found[part].filter(unit => on('profiles') || Object.hasOwn(here, unit.profile)) : []
  const channels = wanted('channels'), settings = wanted('settings')
  // Channels and Home can show lists, so those that are here have to be known even when none are restored.
  const known = on('lists') ? [] : silent(found.lists.filter(unit => unit.to === 'lists' && (on('profiles') || Object.hasOwn(here, unit.profile))))
  return {
    plan: {
      profiles: on('profiles') ? found.people.map(unit => Object.hasOwn(here, String(unit.value.id)) ? { ...unit, quiet: true } : unit) : [],
      lists: wanted('lists'), history: wanted('history'), channels: channels.length ? [...known, ...channels] : [], settings: settings.length ? [...channels.length ? [] : known, ...settings] : [],
      addons: on('addons') ? found.addons.filter(addon => !addon.installed) : [], all: found.addons,
    },
    progress: { sent: { profiles: 0, lists: 0, history: 0, channels: 0, addons: 0, settings: 0 }, missed: {}, failed: [], profiles: here, lists: {}, addons: null, taken: [] },
  }
}

async function addonIds(all: FileAddon[], signal: AbortSignal): Promise<Ids> {
  const { items } = await apiRequest<ApiListResponse<AddonRecord>>('/api/addons', { signal })
  return Object.fromEntries(all.flatMap(({ id, url, manifest }) => {
    const here = id && items.find(item => hasAddon({ url, id: manifest.id }, [{ url: item.source_url, id: item.manifest.id }]))
    return here ? [[id, here.id]] : []
  }))
}

/** Home and the source rules name addons, and one that answers late had no name yet. */
export const settingsAgain = (now: RestoreProgress): RestoreProgress => ({ ...now, addons: null, sent: { ...now.sent, settings: 0 }, missed: { ...now.missed, settings: 0 } })

/** Sends the next request of one part. What was sent is stored, and all of it can be sent again. */
export async function sendRestore(part: RestorePart, plan: RestorePlan, now: RestoreProgress, signal: AbortSignal): Promise<RestoreProgress> {
  if (part === 'addons') return sendNextAddons(plan.addons, now, signal)
  const units = plan[part], from = now.sent[part], { to, profile } = units[from]
  let end = from + 1
  while (units[end]?.to === to && units[end].profile === profile) end++
  const missed = (some: Unit[]) => ({ ...now.missed, [part]: (now.missed[part] ?? 0) + some.filter(unit => !unit.quiet).length })
  // There was no room for this profile.
  if (to !== 'profiles' && !Object.hasOwn(now.profiles, profile)) return { ...now, sent: { ...now.sent, [part]: end }, missed: missed(units.slice(from, end)) }

  const addons = to === 'settings' ? now.addons ?? await addonIds(plan.all, signal) : now.addons
  const some = nextPart(units.slice(from, end), 0, to === 'channels' ? 30 : to === 'settings' ? 1 : 500)
  const items = to === 'items' ? some.flatMap(({ value }) => { const list = now.lists[String(value.list)]; return list ? [{ ...value, list }] : [] }) : some.map(unit => unit.value)
  const more = to === 'lists' ? { create: part === 'lists' } : to === 'settings' ? { lists: now.lists, addons } : to === 'channels' ? { lists: now.lists, taken: [...units.flatMap(unit => unit.to === to && unit.profile === profile ? String(unit.value.id) : []), ...now.taken] } : {}
  const { ids } = items.length ? await apiRequest<{ ids?: (string | null)[] }>(`/api/restore/${to}`, { method: 'POST', body: { version: VERSION, items, ...more }, signal, ...to === 'profiles' ? {} : { profileId: now.profiles[profile] } }) : {}
  const known: Ids = Object.fromEntries((ids ?? []).flatMap((id, index) => id ? [[String(some[index].value.id), id]] : []))
  return {
    ...now, sent: { ...now.sent, [part]: from + some.length }, missed: missed(ids ? some.filter((_, index) => !ids[index]) : []), addons,
    ...to === 'profiles' ? { profiles: { ...now.profiles, ...known } } : to === 'lists' ? { lists: { ...now.lists, ...known } } : to === 'channels' ? { taken: [...now.taken, ...Object.values(known)] } : {},
  }
}
