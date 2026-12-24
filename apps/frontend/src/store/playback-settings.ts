import { z } from 'zod'
import type { PlaybackPreferences, PlayerOverride, PlayerPreferences, SubtitleStyle } from '@/api/types'
import { normalizePlaybackPreferences } from '@/features/media/detail/stream-playback'

const playbackSchema = z.object({
  stream_action: z.enum(['internal', 'external', 'copy']),
  external_player_template: z.string(), external_player_preset: z.string().optional(),
})
const playerSchema = z.object({
  subtitles_enabled: z.boolean(), subtitle_language: z.string().nullable(),
  subtitle_delay_seconds: z.number().finite(), subtitle_size: z.number().min(0.1).max(5),
  subtitle_position: z.number().finite(), subtitle_text_color: z.string(),
  subtitle_background_color: z.string(), subtitle_background_opacity: z.number().min(0).max(1),
  subtitle_outline_width: z.number().min(0).max(6).default(1.5),
  subtitle_outline_color: z.string(), subtitle_outline_style: z.string(), subtitle_font_family: z.string(),
  subtitle_offset_x: z.number().finite(), subtitle_offset_y: z.number().finite(),
  playback_speed: z.number().min(0.25).max(4), preferred_audio_language: z.string().nullable(),
  preferred_audio_track_id: z.string().nullable(),
})
const overrideSchema = playerSchema.partial().extend({
  subtitle_outline_width: z.number().min(0).max(6).optional(),
  // Later additions, which an older app ignores.
  preferred_audio_kind: z.enum(['main', 'commentary', 'description']).optional().catch(undefined),
  preferred_audio_source: z.string().nullable().optional().catch(undefined),
  subtitle_sync: z.record(z.string(), z.number().finite()).optional().catch(undefined),
})
const memory = new Map<string, unknown>()
const pending = new Set<string>()
function read(key: string): unknown {
  if (pending.has(key)) return memory.get(key)
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return memory.get(key) ?? null }
}
function save(key: string, value: unknown) {
  // Continue to work in memory when browser storage is unavailable.
  memory.set(key, value)
  try {
    localStorage.setItem(key, JSON.stringify(value))
    pending.delete(key)
  } catch { pending.add(key) }
}
export const playbackKey = 'wadi.device.playback.v1'
/** Null until this device has a choice of its own. */
export const storedPlayback = () => playbackSchema.safeParse(read(playbackKey)).data ?? null
export async function devicePlayback(loadLegacy: () => Promise<PlaybackPreferences>) {
  const stored = storedPlayback()
  if (stored) return stored
  const imported = normalizePlaybackPreferences(await loadLegacy())
  // A settings save can finish while the legacy request is in flight.
  const latest = storedPlayback()
  if (latest) return latest
  save(playbackKey, imported)
  return imported
}
export async function saveDevicePlayback(value: PlaybackPreferences) {
  const parsed = playbackSchema.parse(value); save(playbackKey, parsed); return parsed
}
export async function devicePlayer(key: string, loadLegacy: () => Promise<PlayerPreferences>) {
  const stored = playerSchema.safeParse(read(key))
  if (stored.success) return stored.data
  const imported = playerSchema.parse(await loadLegacy())
  const latest = playerSchema.safeParse(read(key))
  if (latest.success) return latest.data
  save(key, imported); return imported
}
const styleSchema = playerSchema.pick({
  subtitle_size: true, subtitle_text_color: true, subtitle_background_color: true, subtitle_background_opacity: true,
  subtitle_outline_color: true, subtitle_outline_width: true, subtitle_outline_style: true, subtitle_font_family: true,
})
export function subtitleStyleOf(value: PlayerPreferences): SubtitleStyle { return styleSchema.parse(value) }
// A copy of each profile's style, for when its settings cannot be reached.
const styleKey = (profileId: string | null) => JSON.stringify(['wadi.profile.subtitle-style.v1', profileId])
export function rememberSubtitleStyle(profileId: string | null, style: SubtitleStyle | null) { save(styleKey(profileId), style) }
export function rememberedSubtitleStyle(profileId: string | null) {
  const stored = styleSchema.safeParse(read(styleKey(profileId)))
  return stored.success ? stored.data : null
}
export async function deviceOverride(key: string, loadLegacy: () => Promise<PlayerOverride>) {
  const stored = overrideSchema.safeParse(read(key))
  if (stored.success) return stored.data
  const imported = overrideSchema.parse(await loadLegacy())
  const latest = overrideSchema.safeParse(read(key))
  if (latest.success) return latest.data
  save(key, imported); return imported
}
export function saveDeviceOverride(key: string, value: PlayerOverride) {
  const stored = overrideSchema.safeParse(read(key))
  const parsed = overrideSchema.parse({ ...(stored.success ? stored.data : {}), ...value }); save(key, parsed); return parsed
}

export function resetDeviceOverride(key: string) {
  // Keep a tombstone so the next load cannot re-import the legacy server override.
  save(key, {}); return {}
}
