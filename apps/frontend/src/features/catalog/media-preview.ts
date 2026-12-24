import type { ContinueWatchingItem, MediaPreview } from '@/api/types'
import { stringValue } from '@/lib/utils'

/** What each addon said about a title, in the order they answered. */
export function metasIn(data: unknown): Array<Record<string, unknown>> {
  const responses = data && typeof data === 'object' && 'responses' in data && Array.isArray(data.responses) ? data.responses as unknown[] : []
  return responses.flatMap(item => {
    const body = item && typeof item === 'object' && 'response' in item ? item.response : null
    const meta = body && typeof body === 'object' && 'meta' in body ? body.meta : null
    return meta && typeof meta === 'object' ? [meta as Record<string, unknown>] : []
  })
}

export function mediaPreviewFromMeta(item: ContinueWatchingItem, data: unknown): MediaPreview | null {
  for (const meta of metasIn(data)) {
    const name = stringValue(meta.name) ?? stringValue(meta.title)
    if (!name) continue
    return {
      id: stringValue(meta.id) ?? item.media_id,
      type: stringValue(meta.type) ?? item.media_type,
      name,
      poster: stringValue(meta.poster),
      background: stringValue(meta.background),
      releaseInfo: stringValue(meta.releaseInfo) ?? stringValue(meta.year),
      description: stringValue(meta.description),
      raw: meta,
    }
  }
  return null
}
