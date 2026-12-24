import type { MediaPreview } from '@/api/types'
import { stringValue } from '@/lib/utils'

import { genresOf, ratingOf, runtimeMinutes } from '../../../../shared/title-meta.js'
import { formatMinutes } from './episodes'

/** The one line under a title. What nobody knows is left out. */
export function titleFacts({ type, releaseInfo, raw }: MediaPreview) {
  const released = releaseInfo ?? stringValue(raw.releaseInfo) ?? stringValue(raw.released), film = type === 'movie'
  const length = film ? runtimeMinutes(raw.runtime) : undefined
  return {
    // A film or show says when it began. For a TV channel or an event this can be anything.
    facts: [film || type === 'series' ? /\b(?:19|20)\d{2}\b/.exec(released ?? '')?.[0] : releaseInfo, length && formatMinutes(length), genresOf(raw)[0]].filter(fact => typeof fact === 'string'),
    rating: ratingOf(raw)?.toFixed(1),
  }
}
