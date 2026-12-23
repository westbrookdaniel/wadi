import { queryOptions } from '@tanstack/react-query'
import { useAppStore } from '@/store/app-store'
import { apiRequest } from './client'
export type IntroDbPreferences = { enabled: boolean }
export const introDbPreferencesQuery = (accountRevision: number) => queryOptions({
  queryKey: ['introdb-preferences', accountRevision, useAppStore.getState().activeProfileId],
  queryFn: ({ signal }) => apiRequest<IntroDbPreferences>('/api/settings/introdb', { signal }),
  staleTime: 0,
  retry: false,
})
export const updateIntroDbPreferences = (enabled: boolean, profileId: string | null) =>
  apiRequest<IntroDbPreferences>('/api/settings/introdb', { method: 'PUT', body: { enabled }, profileId, keepalive: true })
