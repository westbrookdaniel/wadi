import { useAppStore } from '@/store/app-store'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  playerDefaultsQuery,
  playerOverrideQuery,
  queryKeys,
  updatePlayerOverride,
  resetPlayerOverride,
} from '@/api/queries'
import type { PlayerOverride, PlayerPreferences } from '@/api/types'

import { initialLocalPlaybackState, type LocalPlaybackState } from './state'

type Key = keyof LocalPlaybackState
/** What each setting is called where it is kept. */
const stored = {
  subtitlesEnabled: 'subtitles_enabled', preferredSubtitleLanguage: 'subtitle_language', subtitleDelay: 'subtitle_delay_seconds', subtitleSync: 'subtitle_sync',
  subtitleSize: 'subtitle_size', subtitlePosition: 'subtitle_position', subtitleTextColor: 'subtitle_text_color',
  subtitleBackgroundColor: 'subtitle_background_color', subtitleBackgroundOpacity: 'subtitle_background_opacity',
  subtitleOutlineColor: 'subtitle_outline_color', subtitleOutlineWidth: 'subtitle_outline_width', subtitleOutlineStyle: 'subtitle_outline_style',
  subtitleFontFamily: 'subtitle_font_family', subtitleOffsetX: 'subtitle_offset_x', subtitleOffsetY: 'subtitle_offset_y',
  playbackSpeed: 'playback_speed', preferredAudioLanguage: 'preferred_audio_language', preferredAudioKind: 'preferred_audio_kind',
  preferredAudioTrackId: 'preferred_audio_track_id', preferredAudioSource: 'preferred_audio_source',
} as const satisfies Record<Key, keyof PlayerOverride>
const keys = Object.keys(stored) as Key[]
/** The outline and background only make sense together, so a title that changes one keeps the rest of them as well. */
const look = ['subtitleBackgroundColor', 'subtitleBackgroundOpacity', 'subtitleOutlineColor', 'subtitleOutlineWidth', 'subtitleOutlineStyle'] as const satisfies Key[]
const styleKeys: readonly Key[] = [...look, 'subtitleSize', 'subtitleTextColor', 'subtitleFontFamily', 'subtitlePosition', 'subtitleOffsetX', 'subtitleOffsetY']

export function usePlayerPreferences({ mediaType, overrideMediaId }: { mediaType: string; overrideMediaId: string }) {
  const profileId = useAppStore(state => state.activeProfileId)
  const queryClient = useQueryClient()
  const playerDefaults = useQuery(playerDefaultsQuery())
  const playerOverride = useQuery(playerOverrideQuery(mediaType, overrideMediaId, Boolean(overrideMediaId), profileId))
  const [playbackState, setPlaybackState] = useState<LocalPlaybackState>(initialLocalPlaybackState)
  const [hydrated, setHydrated] = useState<string | null>(null)
  const playbackStateRef = useRef(playbackState)
  const defaults = useMemo(() => playerDefaults.data ? hydrate(playerDefaults.data, {}) : null, [playerDefaults.data])
  const title = JSON.stringify([profileId, mediaType, overrideMediaId])
  const queryKey = queryKeys.playerOverride(mediaType, overrideMediaId, profileId)
  // A film still has subtitles when its older choices can't be fetched.
  const overrideKnown = playerOverride.isSuccess || playerOverride.isError

  const apply = useCallback((next: LocalPlaybackState) => {
    playbackStateRef.current = next
    setPlaybackState(next)
  }, [])

  const updatePlaybackState = useCallback((patch: Partial<LocalPlaybackState>) => {
    const current = playbackStateRef.current, next = { ...current, ...patch }
    const changed = keys.filter(key => !same(current[key], next[key]))
    if (!changed.length) return
    // Commit deliberate edits in the event handler, before navigation or reload can interrupt React's
    // render/effect cycle. Only what was changed, so the rest still follows the settings.
    if (overrideMediaId) {
      const saved = look.some(key => changed.includes(key)) ? [...changed, ...look] : changed
      queryClient.setQueryData(queryKeys.playerOverride(mediaType, overrideMediaId, profileId), updatePlayerOverride(mediaType, overrideMediaId, toStored(next, saved), profileId))
    }
    apply(next)
  }, [mediaType, overrideMediaId, profileId, queryClient, apply])

  useEffect(() => {
    if (!playerDefaults.data || !overrideKnown || hydrated === title) return
    // Read once for each title. After that, the edits above are the newest there is.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    apply(hydrate(playerDefaults.data, playerOverride.data ?? {}))
    setHydrated(title)
  }, [playerDefaults.data, playerOverride.data, overrideKnown, hydrated, title, apply])

  const reset = (which: readonly Key[]) => {
    if (!defaults) return
    const kept = keys.filter(key => !which.includes(key)), override = queryClient.getQueryData<PlayerOverride>(queryKey) ?? {}
    resetPlayerOverride(mediaType, overrideMediaId, profileId)
    const left = Object.fromEntries(kept.flatMap(key => override[stored[key]] === undefined ? [] : [[stored[key], override[stored[key]]]])) as PlayerOverride
    queryClient.setQueryData(queryKey, updatePlayerOverride(mediaType, overrideMediaId, left, profileId))
    apply({ ...playbackStateRef.current, ...Object.fromEntries(which.map(key => [key, defaults[key]])) })
  }
  const differs = (which: readonly Key[]) => Boolean(defaults) && which.some(key => !same(playbackState[key], defaults![key]))

  return {
    playbackState,
    updatePlaybackState,
    /** False until this title's own choices are known, or can't be. */
    ready: hydrated === title || playerDefaults.isError,
    /** Whether this title looks different from the viewer's settings. */
    styled: differs(styleKeys),
    /** Whether anything about this title does. */
    customised: differs(keys),
    resetStyle: () => reset(styleKeys),
    resetToDefaults: () => reset(keys),
  }
}

const same = (a: unknown, b: unknown) => typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : JSON.stringify(a) === JSON.stringify(b)

function hydrate(defaults: PlayerPreferences, override: PlayerOverride): LocalPlaybackState {
  // A title styled before outlines had a width used this one.
  const width = override.subtitle_outline_style && override.subtitle_outline_width === undefined ? { subtitle_outline_width: 1.5 } : {}
  const source: PlayerOverride = { ...defaults, ...override, ...width,
    // Older versions moved every episode by one amount, and kept a track's place in one file for all of them.
    subtitle_delay_seconds: defaults.subtitle_delay_seconds,
    ...(override.preferred_audio_source ? {} : { preferred_audio_track_id: null }) }
  return Object.fromEntries(keys.map(key => [key, source[stored[key]] ?? initialLocalPlaybackState[key]])) as LocalPlaybackState
}

function toStored(state: LocalPlaybackState, which: readonly Key[]): PlayerOverride {
  return Object.fromEntries(which.map(key => [stored[key], state[key]]))
}
