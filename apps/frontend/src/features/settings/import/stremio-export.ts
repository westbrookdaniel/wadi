import type { AddonManifest } from '@/api/types'
import { count, identity, isObject, parse, readAddons, text, type ImportedAddon, type Loose } from './read-file'

// Reads the file Stremio gives out. Its format is not documented and it can come from anyone, so nothing in it is
// taken as given: whatever does not look right is left behind. Only what is returned here ever leaves the browser.

export type SavedTitle = { type: string; id: string; name: string; poster?: string; year?: string; at: string }
export type WatchedTitle = { type: string; id: string; at: string; video?: string; position: number; duration?: number; watched: boolean; seen?: string; hidden: boolean }
export type StremioExport = { addons: ImportedAddon[]; library: SavedTitle[]; history: WatchedTitle[] }

const MAX_TITLES = 10_000, MAX_ADDONS = 100
/** More rows than any account has. Going through a file made to be slow has to end too. */
const MAX_ROWS = 50_000
/** As many as Stremio shows at once, about. The rest keep their place without filling Continue Watching. */
const CONTINUE = 20
const UNDATED = new Date(0).toISOString()

const seconds = (milliseconds: unknown) => Math.min(1_000_000, Math.round(count(milliseconds) / 1000))
function date(...values: unknown[]) {
  for (const value of values) {
    const time = typeof value === 'string' || typeof value === 'number' ? new Date(value).getTime() : NaN
    // Stremio did not exist before then, but its empty dates do.
    if (time > Date.UTC(2010)) return new Date(Math.min(time, Date.now())).toISOString()
  }
}
function secureLink(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048) return
  try { const url = new URL(value.replace(/^http:/i, 'https:')); return url.protocol === 'https:' && url.href.length <= 2048 ? url.href : undefined } catch { return }
}
/** The rows of a list, however it is wrapped: as it is, by key, or under its own name with a date beside it. */
function rows(value: unknown, name: string): Loose[] {
  const inner = isObject(value) && (Array.isArray(value[name]) || isObject(value[name])) ? value[name] : value
  return (Array.isArray(inner) ? inner : isObject(inner) ? Object.values(inner) : []).slice(0, MAX_ROWS).filter(isObject)
}

const strings = (value: unknown) => Array.isArray(value) ? value.slice(0, 50).filter(item => typeof item === 'string') : []
type Details = { types: string[]; prefixes: string[] }
/** What the addons have details for. The page of any other title would be empty. */
const detailsOf = (manifests: AddonManifest[]): Details[] => manifests.flatMap(manifest => (Array.isArray(manifest.resources) ? manifest.resources.slice(0, 50) : []).flatMap(resource => {
  const { name, types, idPrefixes } = isObject(resource) ? resource : { name: resource, types: manifest.types, idPrefixes: manifest.idPrefixes }
  return name === 'meta' ? [{ types: strings(types), prefixes: strings(idPrefixes) }] : []
})).slice(0, 200)

function readTitle(row: Loose, details: Details[]) {
  const id = identity(row._id), type = row.type
  if (!id || type !== 'movie' && type !== 'series' && type !== 'tv') return null
  const film = type !== 'series'
  if (!(/^tt\d+$/.test(id) && type !== 'tv') && !details.some(({ types, prefixes }) => types.includes(type) && (!prefixes.length || prefixes.some(prefix => id.startsWith(prefix))))) return null
  const state = isObject(row.state) ? row.state : {}, name = text(row.name), changed = date(row._mtime, row._ctime) ?? UNDATED
  const saved: SavedTitle | null = name && !row.removed && !row.temp ? { type, id, name, poster: secureLink(row.poster), year: text(typeof row.year === 'number' ? String(row.year) : row.year, 100), at: date(row._ctime, row._mtime) ?? UNDATED } : null

  // Moving on to the next episode leaves a place of one millisecond in it, and the length of the last one.
  const next = !film && count(state.timeOffset) < 1000
  const video = film ? undefined : identity(state.video_id), position = count(state.timeOffset) && (film || video) ? Math.max(1, seconds(state.timeOffset)) : 0
  // How often a show was watched counts all its episodes; the flag is about this one.
  const watched = film ? count(state.timesWatched) > 0 || count(state.flaggedWatched) > 0 : Boolean(video) && count(state.flaggedWatched) > 0
  const marks = film || typeof state.watched !== 'string' || state.watched.length > 8192 ? undefined : text(state.watched, 8192)
  const seen = marks?.startsWith('undefined:') ? undefined : marks
  const history: WatchedTitle | null = type !== 'tv' && (watched || position || seen)
    ? { type, id, at: date(state.lastWatched, row._mtime, row._ctime) ?? UNDATED, video, position, duration: next ? undefined : seconds(state.duration) || undefined, watched, seen, hidden: Boolean(row.removed && !row.temp) } : null
  return { saved, history, changed }
}

const newest = (a: { at: string }, b: { at: string }) => b.at.localeCompare(a.at)

/** Null when this is no export. */
export function readExport(source: string, installed: { source_url: string; manifest: AddonManifest }[]): StremioExport | null {
  const file = parse(source)
  if (!isObject(file) || !Object.hasOwn(file, 'addons') && !Object.hasOwn(file, 'library')) return null
  const addons = readAddons(rows(file.addons, 'addons'), installed, MAX_ADDONS)
  const details = detailsOf([...installed, ...addons].map(addon => addon.manifest))
  // Some exports repeat a title. The copy that changed last is the one Stremio itself would keep.
  const titles = new Map<string, NonNullable<ReturnType<typeof readTitle>>>()
  for (const row of rows(file.library, 'library')) {
    const inner = isObject(row.d) ? row.d : row, title = readTitle(inner._id ? inner : { ...inner, _id: row._id }, details)
    if (!title || !title.saved && !title.history) continue
    const id = title.saved?.id ?? title.history!.id, known = titles.get(id)
    if (!known || title.changed > known.changed) titles.set(id, title)
  }
  const kept = [...titles.values()].sort((a, b) => b.changed.localeCompare(a.changed)).slice(0, MAX_TITLES)
  // Already in the order of Stremio's own Continue Watching.
  kept.filter(({ history }) => history?.position && !history.hidden && !(history.type === 'movie' && history.watched)).slice(CONTINUE).forEach(({ history }) => { history!.hidden = true })
  return { addons, library: kept.flatMap(title => title.saved ?? []).sort(newest), history: kept.flatMap(title => title.history ?? []).sort(newest) }
}
