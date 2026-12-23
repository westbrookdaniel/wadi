import { z } from 'zod'

import { sessionLifetime, streamSchema } from '@/features/media/detail/playback-session'
import type { PlayableStream } from '@/features/media/detail/types'
import { useAppStore } from '@/store/app-store'
import type { Programme } from './channels'

/** `live` joins the programme where the channel is; otherwise it plays from the beginning. */
export type Showing = { channel: string; item: Programme; live: boolean }
/** What was handed to another app: when, from where in the programme, and the source it plays. Times are in seconds. */
export type Opened = Showing & { at: number; startAt: number; stream: PlayableStream }

const text = z.string().optional()
const openedSchema = z.object({
  channel: z.string(), live: z.boolean(), at: z.number(), startAt: z.number(), stream: streamSchema,
  item: z.object({
    id: z.number(), video: z.string().nullable(), start: z.number(), end: z.number(), label: text, title: text, art: text,
    media: z.object({ type: z.enum(['movie', 'series']), id: z.string(), name: z.string(), poster: text, background: text }).passthrough(),
  }).passthrough(),
})
// Links are private, so they stay in this tab and are gone when it closes.
const storageKey = () => `wadi.channel.${useAppStore.getState().activeProfileId}`

export function saveOpened(opened: Opened) {
  try { sessionStorage.setItem(storageKey(), JSON.stringify(opened)) } catch { /* It is still known until the page goes away. */ }
}
export function readOpened(): Opened | null {
  try {
    const { data } = openedSchema.safeParse(JSON.parse(sessionStorage.getItem(storageKey()) ?? 'null'))
    return data && Date.now() - data.at * 1000 < sessionLifetime ? data as Opened : null
  } catch { return null }
}

// The channel just chosen in the guide. An address that is reloaded, restored or typed has none, so it never opens another app by itself.
let asked: string | null = null
export function askFor(channel: string) { asked = channel }
export const takeAsk = (channel: string) => asked === channel
export function forgetAsk() { asked = null }
