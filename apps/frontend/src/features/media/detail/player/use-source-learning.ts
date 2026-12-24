import { useCallback, useEffect, useRef } from 'react'
import type { AutoPlaybackSettings } from '@/store/auto-playback'
import { useSourceHistory } from '@/store/source-history'
import { localFailure } from '../provider-status'
import type { PlayableStream, PlaybackTarget } from '../types'
import type { PlayerState } from './state'

/** Remembers which sources play here and which don't, once for each. Returns what to call when one fails. */
export function useSourceLearning({ profileId, stream, target, state, settings, keepFamily }: {
  profileId: string | null
  stream: PlayableStream
  target: PlaybackTarget
  state: PlayerState
  settings: AutoPlaybackSettings
  /** The next episode should come from the same release. */
  keepFamily: boolean
}) {
  const record = useSourceHistory(history => history.record)
  const rememberFamily = useSourceHistory(history => history.rememberFamily)
  const learn = settings.learnSourceReliability, { url } = stream
  const failed = useRef(new Set<string>()), succeeded = useRef(new Set<string>())
  const played = useRef({ url, position: 0, seconds: 0 })
  const onFailure = useCallback((source: PlayableStream) => {
    if (!learn || !source.url || failed.current.has(source.url)) return
    failed.current.add(source.url)
    record(profileId, source, false)
  }, [learn, profileId, record])
  const { status, playing, currentTime, sourceUrl } = state
  const broken = status === 'error' && !localFailure(state.error ?? '')
  useEffect(() => {
    if (played.current.url !== url) played.current = { url, position: currentTime, seconds: 0 }
    if (sourceUrl && sourceUrl !== url) return
    if (broken) onFailure(stream)
    if (status !== 'ready' || !playing) return
    const delta = currentTime - played.current.position
    played.current.position = currentTime
    if (delta > 0 && delta <= 3) played.current.seconds += delta
    if (url && played.current.seconds >= 10 && !succeeded.current.has(url)) {
      succeeded.current.add(url)
      if (learn) record(profileId, stream, true)
      if (keepFamily) rememberFamily(profileId, target, stream)
    }
  }, [url, status, playing, currentTime, sourceUrl, stream, target, broken, onFailure, record, profileId, learn, keepFamily, rememberFamily])
  return onFailure
}
