import type { AddonManifest, Profile } from '@/api/types'
import { count, identity, isObject, parse, readAddons, text, type ImportedAddon, type Loose } from './read-file'

// Reads what "Download your data" gives out. It can come from anyone, so whatever does not look right is left
// behind here, and the server looks at everything again. Email, connected apps and invites are never even read.

/** Something to send: where to, and for which profile of the file. */
export type Unit = { to: 'profiles' | 'lists' | 'items' | 'history' | 'dismissals' | 'cleared' | 'opened' | 'channels' | 'settings' | 'player'; profile: string; value: Loose; /** Sent without being counted. */ quiet?: true }
export type FileAddon = ImportedAddon & { /** What the file calls it. */ id?: string }
export type WadiExport = { profiles: Pick<Profile, 'id' | 'name'>[]; addons: FileAddon[] } & Record<'people' | 'lists' | 'history' | 'channels' | 'settings', Unit[]>

/** The only layout of the file there has been. */
export const VERSION = 1
/** More than any account has. Going through a file made to be slow has to end too. */
const MAX_ROWS = 100_000, MAX_PROFILES = 50, MAX_LISTS = 1000, MAX_CHANNELS = 60, MAX_ADDONS = 200
/** No channel this heavy could have been saved, or would be taken. */
const MAX_CHANNEL = 250_000

const whole = (value: unknown) => Math.min(1_000_000, Math.floor(count(value)))
const dateBy = (latest: number) => (value: unknown) => { const time = typeof value === 'string' ? Date.parse(value) : NaN; return Number.isNaN(time) ? undefined : new Date(Math.min(Math.max(time, 0), latest)).toISOString() }
/** A link longer than this is a whole picture, too much for a request, and would not be shown. */
const short = (value: unknown) => typeof value === 'string' && value.length <= 2048 ? value : null
const rows = (value: unknown) => (Array.isArray(value) ? value.slice(0, MAX_ROWS) : []).filter(isObject)
const first = (key: string) => (a: Loose, b: Loose) => String(a[key]).localeCompare(String(b[key]))
const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

/** Null when this is no download from Wadi, and `newer` when it is one that is not known here. */
export function readWadiExport(source: string, installed: { source_url: string; manifest: AddonManifest }[]): WadiExport | 'newer' | null {
  const file = parse(source)
  if (!isObject(file) || typeof file.version !== 'number' || !Array.isArray(file.profiles)) return null
  if (file.version !== VERSION) return 'newer'
  // Nothing in it is from after it was made. A wrong date would otherwise be the newest every time.
  const made = dateBy(Date.now())(file.exported_at), date = dateBy(made ? Date.parse(made) : Date.now())

  const profiles = new Map(rows(file.profiles).sort(first('created_at')).flatMap(row => {
    const id = identity(row.id), name = text(row.name, 40)
    return id && name ? [[id, { id, name, avatar_key: short(row.avatar_key), theme_color: short(row.theme_color), at: date(row.created_at) ?? new Date().toISOString() }] as const] : []
  }).slice(0, MAX_PROFILES))
  /** One profile after the other, because a request is about one. */
  const perProfile = (table: unknown, read: (row: Loose) => Omit<Unit, 'profile'> | null, most = MAX_ROWS) => {
    const groups = Map.groupBy(rows(table), row => row.profile_id)
    return [...profiles.keys()].flatMap(profile => (groups.get(profile) ?? []).slice(0, most).flatMap((row): Unit[] => { const unit = read(row); return unit ? [{ ...unit, profile }] : [] }))
  }

  const lists = perProfile(file.lists, row => {
    const id = identity(row.id), name = text(row.name, 100), at = date(row.created_at)
    return id && name && at ? { to: 'lists', value: { id, name, description: text(row.description, 1000) ?? null, at, changed: date(row.updated_at) ?? at } } : null
  }, MAX_LISTS)
  const owners = new Map(lists.map(unit => [unit.value.id, unit.profile]))
  const items = perProfile(file.list_items, row => {
    const list = row.list_id, id = identity(row.media_id), type = text(row.media_type, 100), title = text(row.title), at = date(row.created_at), video = row.video_id ? identity(row.video_id) : null
    return id && type && title && at && video !== undefined && owners.get(list) === row.profile_id ? { to: 'items', quiet: true, value: { list, type, id, video, title, poster: short(row.poster), year: text(row.release_info, 100) ?? null, at } } : null
  })
  const states = perProfile(file.watch_states, row => {
    const id = identity(row.media_id), type = text(row.media_type, 100), at = date(row.updated_at), video = row.video_id ? identity(row.video_id) : null
    if (!id || !type || !at || video === undefined) return null
    const value = { type, id, video, watched: Boolean(row.watched), position: whole(row.position_seconds), duration: whole(row.duration_seconds) || null, created: date(row.created_at) ?? at, at, dismissed: date(row.dismissed_at) ?? null }
    // What was cleared is not history, but it has to win over older history.
    return { to: 'history', value, ...value.watched || value.position ? {} : { quiet: true } }
  })
  const dismissals = perProfile(file.pick_dismissals, row => {
    const id = identity(row.media_id), type = row.media_type, at = date(row.created_at)
    return id && at && (type === 'movie' || type === 'series') ? { to: 'dismissals', quiet: true, value: { type, id, at } } : null
  })
  // The bell: what was cleared from its list, and when that was last opened.
  const cleared = perProfile(file.cleared_episodes, row => {
    const show = identity(row.media_id), video = identity(row.video_id), at = date(row.cleared_at)
    return show && video && at ? { to: 'cleared', quiet: true, value: { show, video, at } } : null
  })
  const opened = perProfile(file.new_episodes_opened, row => { const at = date(row.opened_at); return at ? { to: 'opened', quiet: true, value: { at } } : null }, 1)

  const places = new Map(rows(file.channel_places).map(row => [row.channel_id, row.aired]))
  const own = rows(file.channels).filter(row => row.kind === 'own').sort((a, b) => count(a.number) - count(b.number))
  const channels = perProfile(own, row => {
    const id = identity(row.id), config = parse(row.config_json), name = text(row.name, 40)
    const value = { id, key: row.ready_key, name, number: row.number, colour: row.colour, config, aired: places.get(row.id) }
    return id && name && isObject(config) && size(value) <= MAX_CHANNEL ? { to: 'channels', value } : null
  }, MAX_CHANNELS)

  // Those who never chose whether to skip had the choice of the account, which is not brought over.
  const skips = isObject(file.account) && file.account.introdb_enabled === false ? false : null
  const chosen = rows(file.user_settings), missing = skips === null ? [] : [...profiles.keys()].filter(id => !chosen.some(row => row.profile_id === id)).map(profile_id => ({ profile_id }))
  const settings = perProfile([...chosen, ...missing], row => {
    const value = { layout: parse(row.browse_layout_json), playback: parse(row.playback_prefs_json), automatic: parse(row.auto_playback_json), subtitles: parse(row.subtitle_style_json), skip: typeof row.skip_segments_enabled === 'boolean' ? row.skip_segments_enabled : skips }
    return size(value) <= MAX_CHANNEL ? { to: 'settings', value } : null
  }, 1)
  const player = perProfile(file.player_settings, row => {
    const type = row.media_type === '' ? '' : text(row.media_type), id = row.media_id === '' ? '' : identity(row.media_id), value = parse(row.value)
    return type !== undefined && id !== undefined && isObject(value) && size(value) < 5000 ? { to: 'player', quiet: true, value: { type, id, value } } : null
  })

  const addons = rows(file.addons).sort((a, b) => count(a.sort_order) - count(b.sort_order) || first('installed_at')(a, b)).map(row => ({ transportUrl: row.source_url, manifest: parse(row.manifest_json), config: parse(row.config_json), id: row.id })), byLink = new Map(addons.map(row => [text(row.transportUrl, 16385), row]))
  return {
    profiles: [...profiles.values()], people: [...profiles.values()].map(value => ({ to: 'profiles', profile: '', value })),
    lists: [...lists, ...items], history: [...states, ...dismissals, ...cleared, ...opened], channels, settings: [...settings, ...player],
    addons: readAddons(addons, installed, MAX_ADDONS).map(addon => { const row = byLink.get(addon.url); return { ...addon, id: identity(row?.id), ...isObject(row?.config) && size(row.config) <= 16_000 ? { config: row.config } : {} } }),
  }
}
