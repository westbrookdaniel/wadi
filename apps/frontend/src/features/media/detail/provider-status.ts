import { parseStreamMetadata } from './stream-metadata'

export function placeholderReason(stream: unknown, duration: number) {
  if (!Number.isFinite(duration) || duration <= 0 || duration > 30) return null
  const advertisedSize = parseStreamMetadata(stream).sizeBytes.value
  const text = Object.values(parseStreamMetadata(stream).raw).filter(Boolean).join(' ')
  const uncachedNotice = /not cached|uncached|\[(?:TB|RD|AD|PM)\s*⬇/i.test(text)
  if (!uncachedNotice && !(advertisedSize && advertisedSize >= 50_000_000)) return null
  return 'This source returned a short provider notice instead of the video. It is likely not cached yet on the debrid service. Try a cached source.'
}

/** Turn a detailed failure reason into the end of "MediaFusion ...". */
function failurePhrase(reason: string) {
  if (/cached|provider notice/i.test(reason)) return "doesn't have this video ready yet"
  if (/took too long|timed? ?out/i.test(reason)) return "didn't respond"
  if (/\b404\b/.test(reason)) return "couldn't find this video"
  if (/\b40[13]\b/.test(reason)) return "wouldn't share this video"
  if (/HTTP [45]|\b5\d\d\b/.test(reason)) return 'returned an error'
  if (/could not be reached|network|failed to fetch/i.test(reason)) return "couldn't be reached"
  return "couldn't play this video"
}

export function recoveryLine(reason: string, from?: string, to?: string) {
  return `${from ?? 'That source'} ${failurePhrase(reason)}, so we're trying ${to && to !== from ? to : 'another source'}`
}
