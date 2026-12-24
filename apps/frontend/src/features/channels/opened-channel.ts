import { z } from 'zod'

import { isHandheld } from '@/features/media/detail/external-players'
import { sessionLifetime, streamSchema } from '@/features/media/detail/playback-session'
import type { PlayableStream } from '@/features/media/detail/types'
import { useAppStore } from '@/store/app-store'
import type { Programme } from './channels'

/** `live` joins the programme where the channel is; otherwise it plays from the beginning. */
export type Showing = { channel: string; item: Programme; live: boolean }
/** What was handed to another app: when, when it would be over, and the source it plays, if that is still known. Times are in seconds. */
export type Opened = Showing & { at: number; until: number; stream?: PlayableStream }

const text = z.string().optional()
const openedSchema = z.object({
  channel: z.string(), live: z.boolean(), at: z.number(), until: z.number(), stream: streamSchema,
  item: z.object({
    id: z.number(), video: z.string().nullable(), start: z.number(), end: z.number(), label: text, title: text, art: text,
    media: z.object({ type: z.enum(['movie', 'series']), id: z.string(), name: z.string(), poster: text, background: text }).passthrough(),
  }).passthrough(),
})
// Links are private, so they stay in this tab and are gone when it closes.
const storageKey = () => `wadi.channel.${useAppStore.getState().activeProfileId}`

export function saveOpened(opened: Opened) {
  try { sessionStorage.setItem(storageKey(), JSON.stringify(opened)) } catch { /* It is still known until the page goes away. */ }
  remember(opened)
}
export function readOpened(): Opened | null {
  try {
    const { data } = openedSchema.safeParse(JSON.parse(sessionStorage.getItem(storageKey()) ?? 'null'))
    return data && Date.now() - data.at * 1000 < sessionLifetime ? data as Opened : null
  } catch { return null }
}

// A phone often closes Wadi while another app covers it, and the tab's storage goes with it. This stays on the device: which channel and programme, and when, never the link.
const REMEMBERED_KEY = 'wadi.last-channel'
const GRACE = 30 * 60, LONGEST = 6 * 3600
/** Read by the boot script too, which starts Wadi on that channel instead of Home. `keep` is when it stops being of use: a little after the programme could have been finished. */
const rememberedSchema = z.object({ profile: z.string(), channel: z.string(), item: z.number(), live: z.boolean(), at: z.number(), until: z.number(), keep: z.number() })

function remember({ channel, item, live, at, until }: Opened) {
  // On a computer Wadi stays open beside the player.
  if (!isHandheld()) return
  const now = Date.now() / 1000, keep = Math.min(Math.max(until, now) + GRACE, now + LONGEST)
  try { localStorage.setItem(REMEMBERED_KEY, JSON.stringify({ profile: useAppStore.getState().activeProfileId, channel, item: item.id, live, at, until, keep })) } catch { /* A cold start then opens Home. */ }
}
export function readRemembered() {
  try {
    const { data } = rememberedSchema.safeParse(JSON.parse(localStorage.getItem(REMEMBERED_KEY) ?? 'null'))
    const { token, activeProfileId } = useAppStore.getState(), now = Date.now() / 1000
    return data && token && data.profile === activeProfileId && data.at <= now && now < data.keep ? data : null
  } catch { return null }
}
/** Whether the boot script went to the channel by itself, and nobody has left it since. */
export const isReturning = () => document.documentElement.dataset.boot === 'channel'
/** For whoever leaves the channel's screen. */
export function forgetRemembered() {
  if (isReturning()) delete document.documentElement.dataset.boot
  try { localStorage.removeItem(REMEMBERED_KEY) } catch { /* It lapses by itself. */ }
}

// The channel just chosen in the guide. An address that is reloaded, restored or typed has none, so it never opens another app by itself.
let asked: string | null = null
export function askFor(channel: string) { asked = channel }
export const takeAsk = (channel: string) => asked === channel
export function forgetAsk() { asked = null }
