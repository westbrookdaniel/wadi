import { QueryClient } from '@tanstack/react-query'

import { restoreLastVisit } from './last-visit'
import { queryKeys } from './queries'

function createQueryClient() { return new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 30,
      retry: 1,
    },
  },
}) }

let previous: { revision: number; profileId: string | null; client: QueryClient } | undefined

/** A new client for each session and profile, so nothing can show another one's data. */
export function openScope(revision: number, profileId: string | null) {
  const client = createQueryClient()
  const restoredFrom = restoreLastVisit(client)
  // Signing in loads the account and its profiles before a profile is known. Nothing else is carried over.
  if (previous?.revision === revision && previous.profileId === null && profileId) {
    for (const key of [queryKeys.me, queryKeys.profiles]) {
      const loaded = previous.client.getQueryState([key[0], { authRevision: revision, profileId: null }])
      if (loaded?.data !== undefined) client.setQueryData(key, loaded.data, { updatedAt: loaded.dataUpdatedAt })
    }
  }
  previous = { revision, profileId, client }
  return { client, restoredFrom }
}

/** The client in use, for what is not drawn inside the app itself. */
export const currentClient = () => previous?.client
