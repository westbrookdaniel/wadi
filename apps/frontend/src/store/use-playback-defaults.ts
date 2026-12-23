import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { apiRequest } from '@/api/client'
import { useAppStore } from './app-store'
import { autoPlaybackSchema, useAutoPlayback, type AutoPlaybackSettings } from './auto-playback'

const responseSchema = z.object({ settings: autoPlaybackSchema.nullable() })

export function usePlaybackDefaults() {
  const profileId = useAppStore(state => state.activeProfileId)
  const revision = useAppStore(state => state.authRevision)
  const deviceSettings = useAutoPlayback(state => state.settings)
  const updateDevice = useAutoPlayback(state => state.update)
  const client = useQueryClient()
  const key = ['profile-playback-defaults', revision, profileId]
  const path = `/api/profiles/${encodeURIComponent(profileId ?? '')}/playback-settings`
  const profile = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => responseSchema.parse(await apiRequest(path, { signal })),
    enabled: Boolean(profileId),
    staleTime: 60_000,
    retry: false,
  })
  /** `null` goes back to this device's defaults. Bound to the profile it was created for. */
  const save = async (settings: AutoPlaybackSettings | null) => {
    if (!profileId) { if (settings) updateDevice(settings); return settings }
    // An older read must not replace what is being saved.
    await client.cancelQueries({ queryKey: key })
    const result = responseSchema.parse(await apiRequest(path, { method: settings ? 'PUT' : 'DELETE', body: settings ?? undefined, keepalive: true }))
    await client.cancelQueries({ queryKey: key })
    client.setQueryData(key, result)
    return result.settings
  }
  return {
    settings: profile.data?.settings ?? deviceSettings,
    deviceSettings,
    /** What this profile saved itself, or null while it follows the device. */
    saved: profileId ? profile.data?.settings ?? null : deviceSettings,
    key: JSON.stringify(key),
    ready: !profileId || !profile.isPending,
    profileId,
    hasProfileDefaults: Boolean(profile.data?.settings),
    /** Only when there is nothing to show; a failed refresh keeps what was loaded. */
    profileError: profile.data ? null : profile.error,
    retryProfile: () => profile.refetch(),
    save,
  }
}
