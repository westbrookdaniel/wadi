import { ApiError, apiRequest } from '@/api/client'
import type { ImportedAddon } from './read-file'
import type { StremioExport } from './stremio-export'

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

export type FailedAddon = { addon: ImportedAddon; error: string }
export type Progress<P extends string> = {
  /** How many of each have been sent, and how many of those did not make it. */
  sent: Record<P, number>; missed: Partial<Record<P, number>>; failed: FailedAddon[]
}

export async function sendAddons(addons: ImportedAddon[], signal: AbortSignal): Promise<FailedAddon[]> {
  const configs = addons.some(addon => addon.config) ? { configs: addons.map(addon => addon.config ?? null) } : {}
  const { items } = await apiRequest<{ items: { status: string; error?: string }[] }>('/api/import/addons', { method: 'POST', body: { urls: addons.map(addon => addon.url), ...configs }, signal })
  return addons.flatMap((addon, index) => items[index]?.status === 'failed' ? [{ addon, error: items[index].error ?? '' }] : [])
}
export async function sendNextAddons<N extends Progress<'addons'>>(all: ImportedAddon[], progress: N, signal: AbortSignal): Promise<N> {
  const from = progress.sent.addons, addons = nextPart(all, from, 6), failed = [...progress.failed, ...await sendAddons(addons, signal)]
  return { ...progress, sent: { ...progress.sent, addons: from + addons.length }, failed, missed: { ...progress.missed, addons: failed.length } }
}

export type StremioPart = keyof StremioExport
export type StremioPlan = StremioExport & { profileId: string }
export type StremioProgress = Progress<StremioPart> & { /** Shows in a row, with nobody to say which episodes they have. */ unanswered: number }
export const nothingSent = (): StremioProgress => ({ sent: { addons: 0, library: 0, history: 0 }, missed: {}, failed: [], unanswered: 0 })

/** Sends the next part of one list. Everything before `progress.sent` is safely stored, so this can stop and go on at any time. */
export async function sendPart(part: StremioPart, plan: StremioPlan, progress: StremioProgress, signal: AbortSignal): Promise<StremioProgress> {
  if (part === 'addons') return sendNextAddons(plan.addons, progress, signal)
  const from = progress.sent[part], sent = (length: number) => ({ ...progress.sent, [part]: from + length })
  const post = <T>(body: unknown) => apiRequest<T>(`/api/import/${part}`, { method: 'POST', body, profileId: plan.profileId, signal })
  if (part === 'library') {
    const items = nextPart(plan.library, from, 500)
    await post({ items })
    return { ...progress, sent: sent(items.length) }
  }
  const items = nextPart(plan.history, from, 500, { is: item => Boolean(item.seen), max: 12 }), shows = items.filter(item => item.seen).length
  // An addon that is down would hold up every part that asks it.
  const { missed } = await post<{ missed: number }>({ items, ask: progress.unanswered < 24 })
  return { ...progress, sent: sent(items.length), missed: { ...progress.missed, history: (progress.missed.history ?? 0) + missed }, unanswered: missed && missed === shows ? progress.unanswered + shows : shows ? 0 : progress.unanswered }
}

export const problemText = (error: unknown) => error instanceof ApiError ? error.message : 'Something went wrong. Please try again.'
