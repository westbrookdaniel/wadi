import { useCallback, useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { queryKeys, updateWatchProgress } from '@/api/queries'
import type { WatchState } from '@/api/types'
import { useAppStore } from '@/store/app-store'
import type { AutoPlaybackSettings } from '@/store/auto-playback'
import { acknowledgePlaybackPosition, savePlaybackPosition } from '../playback-session'
import type { PlaybackTarget } from '../types'
import type { PlayerState } from './state'

type Place = { position: number; duration: number; target: PlaybackTarget; submittedAt: number; profileId: string | null }

/** Saves a position on this device and in the account. A channel keeps its own place, so nothing is saved for one. */
export function useSavedProgress(target: PlaybackTarget, settings: AutoPlaybackSettings) {
  const profileId = useAppStore(state => state.activeProfileId)
  const queryClient = useQueryClient()
  const lastSaved = useRef(0)
  const { mutate } = useMutation({
    scope: { id: JSON.stringify([profileId, target.mediaType, target.mediaId, target.videoId]) },
    mutationFn: (place: Place) => {
      // A queued write may outlive navigation or a profile switch. Never send
      // the old profile's progress using the newly selected profile's session.
      if (place.profileId !== useAppStore.getState().activeProfileId) return Promise.reject(new Error('Playback profile changed'))
      return updateWatchProgress({
        media_type: place.target.mediaType,
        media_id: place.target.mediaId,
        video_id: place.target.videoId,
        ignore_start_seconds: settings.ignoreStartSeconds,
        finish_remaining_seconds: settings.finishRemainingSeconds,
        position_seconds: Math.max(0, Math.floor(place.position)),
        duration_seconds: Math.floor(place.duration),
      })
    },
    onSuccess: (state, place) => {
      if (place.profileId !== useAppStore.getState().activeProfileId) return
      acknowledgePlaybackPosition(place.target, place.submittedAt, state)
      const watchData = queryKeys.watchData(state.media_type, state.media_id)
      queryClient.setQueryData(watchData, (existing: { items?: WatchState[] } | undefined) => {
        if (!existing) return { media_type: state.media_type, media_id: state.media_id, items: [state] }
        const items = existing.items ?? [], saved = items.some(item => (item.video_id ?? null) === state.video_id)
        return { ...existing, items: saved ? items.map(item => (item.video_id ?? null) === state.video_id ? state : item) : [...items, state] }
      })
      for (const queryKey of [['episodes', state.media_id], watchData, queryKeys.continueWatching(20), queryKeys.continueWatching(12)]) void queryClient.invalidateQueries({ queryKey })
    },
  })
  // A place reached as one profile says nothing about another that is switched to meanwhile.
  const [openedBy] = useState(profileId)
  const save = useCallback((position: number, duration: number) => {
    if (target.channel || profileId !== openedBy || profileId !== useAppStore.getState().activeProfileId) return
    if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return
    const submittedAt = savePlaybackPosition(target, position) ?? Date.now()
    lastSaved.current = position
    mutate({ position, duration, target, submittedAt, profileId })
  }, [target, profileId, openedBy, mutate])
  return { save, lastSaved }
}

/** Keeps the place on this device, every second. */
export function useDeviceCheckpoints(target: PlaybackTarget, url: string | undefined, { status, sourceUrl, currentTime }: PlayerState) {
  const ready = status === 'ready', second = Math.floor(currentTime)
  useEffect(() => {
    if (ready && (!sourceUrl || sourceUrl === url)) savePlaybackPosition(target, second)
  }, [target, second, ready, sourceUrl, url])
}

/** Keeps the place in the account, every 15 seconds of the video. */
export function useAccountCheckpoints({ save, lastSaved }: ReturnType<typeof useSavedProgress>, { status, currentTime, duration }: PlayerState) {
  const ready = status === 'ready'
  useEffect(() => {
    if (ready && Math.abs(currentTime - lastSaved.current) >= 15) save(currentTime, duration)
  }, [ready, currentTime, duration, save, lastSaved])
}
