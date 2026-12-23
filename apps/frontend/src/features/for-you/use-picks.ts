import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { isKnownTitle } from '@/api/known-titles'
import { picksQuery, refreshPicksQuery } from '@/api/queries'
import type { MediaPreview, Pick } from '@/api/types'

export type PickedTitle = MediaPreview & { reason: string | null }

const SLOW_MS = 2000
const SETTLE_MS = 5000

function toTitle({ facts, reason }: Pick): PickedTitle {
  const { id, type, name, poster, background, releaseInfo, description, rating, directors } = facts
  return { id, type, name, poster, background, releaseInfo, description, reason: reason?.text ?? null, raw: { ...facts, imdbRating: rating, director: directors } }
}

/**
 * This profile's picks. What is returned never changes while the page is open: the last ones
 * known, from this visit or the copy of the last, show at once, and newer ones are used the
 * next time the page opens.
 * With `wait`, a profile that has no picks yet waits for its first ones instead.
 */
export function usePicks(enabled: boolean, { wait = false } = {}) {
  const queryClient = useQueryClient()
  const { data, isError } = useQuery({ ...picksQuery(), enabled })
  const [shown, setShown] = useState<PickedTitle[] | null>(null)
  const empty = Boolean(data?.stale && !data.items.length)
  if (enabled && !shown && (isError || data && !(wait && empty))) setShown((data?.items ?? []).filter(item => !isKnownTitle(item.facts)).map(toTitle))

  useEffect(() => {
    if (!enabled || shown || wait) return
    const timer = window.setTimeout(() => setShown([]), SLOW_MS)
    return () => window.clearTimeout(timer)
  }, [enabled, shown, wait])

  const stale = enabled && Boolean(data?.stale)
  useEffect(() => {
    if (!stale) return
    const { queryKey } = picksQuery()
    const refresh = () => queryClient.fetchQuery(refreshPicksQuery()).then(
      fresh => { queryClient.setQueryData(queryKey, fresh) },
      () => { if (wait) setShown(current => current ?? []) },
    )
    if (wait && empty) { void refresh(); return }
    const timer = window.setTimeout(refresh, SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [empty, queryClient, stale, wait])

  return { picks: enabled ? shown ?? [] : [], isLoading: enabled && !shown }
}
