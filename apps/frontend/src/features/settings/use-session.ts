import { useMutation, useQueryClient } from '@tanstack/react-query'
import { logout, selectProfile } from '@/api/queries'
import { flushAutosaves } from '@/lib/autosave'
import { useAppStore } from '@/store/app-store'
import { MAX_PROFILES } from '../../../shared/profiles.js'

/** The server refuses more. */
export const PROFILE_LIMIT = MAX_PROFILES

/** Both wait for settings that are still being saved. */
export function useSwitchProfile() {
  return useMutation({
    mutationFn: async (profileId: string) => { await flushAutosaves(); return selectProfile(profileId) },
    // The app starts over with an empty cache for the new profile.
    onSuccess: ({ active_profile_id }) => { useAppStore.getState().setSelectedListId(null); useAppStore.getState().setActiveProfileId(active_profile_id) },
  })
}
export function useSignOut() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const { authRevision } = useAppStore.getState(), isSame = () => useAppStore.getState().authRevision === authRevision
      await flushAutosaves()
      // Either request may find this session ended. The tab may then go on with one started in another tab, which stays.
      if (isSame()) await logout().catch(() => {})
      if (isSame()) useAppStore.getState().setToken(null)
    },
    onSettled: () => client.clear(),
  })
}
