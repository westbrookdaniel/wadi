import type { AddonManifest } from '@/api/types'
import { addonLink, hasAddon } from '../../../../shared/addon-links.js'

// For reading files that can come from anyone: whatever does not look right is left behind.

export const MAX_FILE_BYTES = 64 * 1024 * 1024
export type ImportedAddon = { url: string; name: string; manifest: AddonManifest; installed: boolean; /** What was set up in Wadi, not in the link. */ config?: Loose }

/** Nothing when it is not JSON. */
export const parse = (value: unknown): unknown => { try { return typeof value === 'string' ? JSON.parse(value) : undefined } catch { return undefined } }
export type Loose = Record<string, unknown>
export const isObject = (value: unknown): value is Loose => typeof value === 'object' && value !== null && !Array.isArray(value)
export const text = (value: unknown, max = 512) => typeof value === 'string' ? value.replace(/\p{Cc}+/gu, ' ').trim().slice(0, max).toWellFormed() || undefined : undefined
/** An id is used as it is or not at all. The server's limit is in bytes too. */
export const identity = (value: unknown) => typeof value === 'string' && value.length <= 512 && text(value) === value && new TextEncoder().encode(value).length <= 1000 ? value : undefined
export const count = (value: unknown) => { const number = typeof value === 'object' ? 0 : Number(value); return Number.isFinite(number) && number > 0 ? number : 0 }

/** Only this computer or this home can reach them, and Wadi's server asks addons from outside. */
const isLocal = (url: string) => /^(?:localhost|.+\.local|0\.0\.0\.0|127\..+|10\..+|192\.168\..+|172\.(?:1[6-9]|2\d|3[01])\..+|\[.+\])$/.test(new URL(url).hostname)
// Stremio's first subtitles addon is in many accounts and no longer answers.
const isGone = (url: string) => /^https?:\/\/[^/]+\.strem\.io\/stremio\/v1\/?$/.test(url)

export function readAddons(rows: Loose[], installed: { source_url: string; manifest: AddonManifest }[], most: number) {
  const here = installed.map(addon => ({ url: addon.source_url, id: addon.manifest.id })), seen: typeof here = [], addons: ImportedAddon[] = []
  for (const row of rows.slice(0, 1000)) {
    const url = text(row.transportUrl, 16385) ?? ''
    if (addons.length >= most || !addonLink(url) || url.length > 16384 || isLocal(url) || isGone(url)) continue
    const manifest = isObject(row.manifest) ? row.manifest as AddonManifest : {}, addon = { url, id: manifest.id }
    if (hasAddon(addon, seen)) continue
    seen.push(addon)
    addons.push({ url, name: text(manifest.name, 100) ?? new URL(url).hostname, manifest, installed: hasAddon(addon, here) })
  }
  return addons
}
