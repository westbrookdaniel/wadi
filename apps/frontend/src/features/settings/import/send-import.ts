import { ApiError, apiRequest } from '@/api/client'
import type { StremioAddon, StremioExport } from './stremio-export'

/** Together they stay under the server's limit of 1 MB, in any alphabet. */
const MAX_CHARACTERS = 250_000
/** One part of a list, no longer or heavier than the server takes at once. */
export function nextPart<T>(items: T[], from: number, max: number, heavy: { is: (item: T) => boolean; max: number } = { is: () => false, max: 0 }) {
  let end = from, size = 0, slow = 0
  while (end < items.length && end - from < max) {
    size += JSON.stringify(items[end]).length
    if (heavy.is(items[end])) slow++
    if (end > from && (size > MAX_CHARACTERS || slow > heavy.max)) break
    end++
  }
  return items.slice(from, end)
}

export type Part = keyof StremioExport
export type FailedAddon = { addon: StremioAddon; error: string }
export type Progress = {
  /** How many of each have been sent, and how many of those did not make it. */
  sent: Record<Part, number>; missed: number; failed: FailedAddon[]
  /** Shows in a row, with nobody to say which episodes they have. */
  unanswered: number
}
export const nothingSent = (): Progress => ({ sent: { addons: 0, library: 0, history: 0 }, missed: 0, failed: [], unanswered: 0 })

const post = <T>(part: Part, body: unknown, options: { profileId: string; signal: AbortSignal }) => apiRequest<T>(`/api/import/${part}`, { method: 'POST', body, ...options })

export async function sendAddons(addons: StremioAddon[], options: { profileId: string; signal: AbortSignal }): Promise<FailedAddon[]> {
  const { items } = await post<{ items: { status: string; error?: string }[] }>('addons', { urls: addons.map(addon => addon.url) }, options)
  return addons.flatMap((addon, index) => items[index]?.status === 'failed' ? [{ addon, error: items[index].error ?? '' }] : [])
}

/** Sends the next part of one list. Everything before `progress.sent` is safely stored, so this can stop and go on at any time. */
export async function sendPart(part: Part, plan: StremioExport, progress: Progress, options: { profileId: string; signal: AbortSignal }): Promise<Progress> {
  const from = progress.sent[part], sent = (length: number) => ({ ...progress.sent, [part]: from + length })
  if (part === 'addons') {
    const addons = nextPart(plan.addons, from, 6), failed = await sendAddons(addons, options)
    return { ...progress, sent: sent(addons.length), failed: [...progress.failed, ...failed] }
  }
  if (part === 'library') {
    const items = nextPart(plan.library, from, 500)
    await post(part, { items }, options)
    return { ...progress, sent: sent(items.length) }
  }
  const items = nextPart(plan.history, from, 500, { is: item => Boolean(item.seen), max: 12 }), shows = items.filter(item => item.seen).length
  // An addon that is down would hold up every part that asks it.
  const { missed } = await post<{ missed: number }>(part, { items, ask: progress.unanswered < 24 }, options)
  return { ...progress, sent: sent(items.length), missed: progress.missed + missed, unanswered: missed && missed === shows ? progress.unanswered + shows : shows ? 0 : progress.unanswered }
}

export const problemText = (error: unknown) => error instanceof ApiError ? error.message : 'Something went wrong. Please try again.'
