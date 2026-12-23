import { useCallback, useMemo } from 'react'
import { useQueries, useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query'
import { addonsQuery, streamsQuery } from '@/api/queries'
import type { AddonRecord } from '@/api/types'
import type { PlayableStream } from './types'

export function streamAddons(addons: AddonRecord[], type: string, id: string) {
  return addons.filter(addon => addon.manifest.resources?.some(resource => {
    const declaration = typeof resource === 'string' ? { name: resource, types: addon.manifest.types, idPrefixes: Array.isArray(addon.manifest.idPrefixes) ? addon.manifest.idPrefixes as string[] : [] } : resource as { name?: string; types?: string[]; idPrefixes?: string[] } | null
    return declaration?.name === 'stream' && declaration.types?.includes(type)
      && (!declaration.idPrefixes?.length || declaration.idPrefixes.some(prefix => id.startsWith(prefix)))
  }))
}

export type Sources = ReturnType<typeof useStreams>

// Separate cache entries let each provider publish or retain its own results.
export function useStreams(type: string, id: string, enabled = true) {
  const { data, error, isFetching, isSuccess, isError, refetch } = useQuery({ ...addonsQuery(), enabled })
  const providers = useMemo(() => streamAddons(data ?? [], type, id), [data, type, id])
  return useQueries({
    queries: providers.map(addon => streamsQuery(type, id, enabled, addon.id)),
    // Kept between renders, or a list of several hundred is put together again on every one.
    combine: useCallback((results: UseQueryResult<PlayableStream[]>[]) => ({
      data: results.flatMap(result => result.data ?? []),
      addons: results.map((result, index) => ({
        addon: providers[index],
        name: providers[index].manifest.name ?? providers[index].id,
        state: result.isFetching && (!result.data || result.error) ? 'searching' as const : result.error ? 'failed' as const : 'done' as const,
        message: result.error?.message ?? null,
        onRetry: () => { void result.refetch() },
      })),
      isFetching: enabled && (isFetching || results.some(result => result.isFetching)),
      /** Some addon has yet to give its first answer. Looking again for more is not that. */
      isSearching: enabled && (isFetching && !data || results.some(result => result.isFetching && !result.data)),
      isSuccess: isSuccess && (results.length === 0 || results.some(result => result.isSuccess)),
      isError: isError || results.some(result => result.isError),
      error,
      refetch: () => error ? refetch() : Promise.allSettled(results.map(result => result.refetch())),
    }), [providers, enabled, data, error, isFetching, isSuccess, isError, refetch]),
  })
}

export async function prefetchStreams(client: QueryClient, type: string, id: string) {
  const addons = await client.fetchQuery(addonsQuery())
  await Promise.allSettled(streamAddons(addons, type, id).map(addon => client.prefetchQuery(streamsQuery(type, id, true, addon.id))))
}
