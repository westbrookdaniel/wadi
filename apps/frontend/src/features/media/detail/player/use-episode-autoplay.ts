import { useCallback, useEffect, useRef } from 'react'

/** One prompt per episode, including after cancellation or a source change. */
export function useEpisodeAutoplay({ episodeKey, enabled, playing, currentTime, duration, leadSeconds, waitForEnd, onPrompt }: {
  episodeKey: string
  enabled: boolean
  playing: boolean
  currentTime: number
  duration: number
  leadSeconds: number
  /** True while the prompt must not cover something still playing. */
  waitForEnd?: () => boolean
  onPrompt: () => void
}) {
  const previousEpisode = useRef(episodeKey)
  const promptedEpisode = useRef<string | null>(null)
  const onEnded = useCallback(() => {
    if (!enabled || promptedEpisode.current === episodeKey) return
    promptedEpisode.current = episodeKey
    onPrompt()
  }, [enabled, episodeKey, onPrompt])
  useEffect(() => {
    // Player metadata from the previous source can survive for one render.
    if (previousEpisode.current !== episodeKey) {
      previousEpisode.current = episodeKey
      promptedEpisode.current = null
      return
    }
    if (leadSeconds > 0 && playing && Number.isFinite(duration) && duration > 0 && currentTime >= Math.max(duration / 2, duration - leadSeconds) && !waitForEnd?.()) onEnded()
  }, [episodeKey, leadSeconds, playing, duration, currentTime, waitForEnd, onEnded])
  return onEnded
}
