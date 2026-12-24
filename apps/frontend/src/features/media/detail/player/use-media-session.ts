import { useEffect, useRef } from 'react'

/** Names the video on a lock screen and answers its buttons and a keyboard's media keys. */
export function useMediaSession({ enabled, title, line, artwork, playing, position, duration, speed, onPlay, onPause, onSeek }: {
  enabled: boolean
  title: string
  line?: string
  artwork?: string
  playing: boolean
  position: number
  duration: number
  speed: number
  onPlay: () => void
  onPause: () => void
  onSeek: (seconds: number) => void
}) {
  const session = enabled && 'mediaSession' in navigator ? navigator.mediaSession : null
  useEffect(() => {
    if (!session || typeof MediaMetadata === 'undefined') return
    session.metadata = new MediaMetadata({ title, artist: line, artwork: artwork ? [{ src: artwork }] : [] })
    return () => { session.metadata = null }
  }, [session, title, line, artwork])
  useEffect(() => { if (session) session.playbackState = playing ? 'playing' : 'paused' }, [session, playing])
  // Whole seconds are enough, because the system counts on by itself.
  const second = Math.floor(position)
  useEffect(() => {
    try { session?.setPositionState?.(duration > 0 ? { duration, position: Math.min(second, duration), playbackRate: speed } : undefined) } catch { /* Some browsers refuse what others accept. */ }
  }, [session, second, duration, speed])
  const latest = useRef({ second, duration, onPlay, onPause, onSeek })
  useEffect(() => { latest.current = { second, duration, onPlay, onPause, onSeek } })
  const seekable = duration > 0
  useEffect(() => {
    if (!session) return
    const by = (seconds: number) => {
      const { onSeek, second, duration } = latest.current
      onSeek(Math.min(duration, Math.max(0, second + seconds)))
    }
    const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [['play', () => latest.current.onPlay()], ['pause', () => latest.current.onPause()], ...seekable ? [
      ['seekbackward', ({ seekOffset }) => by(-(seekOffset ?? 10))],
      ['seekforward', ({ seekOffset }) => by(seekOffset ?? 10)],
      ['seekto', ({ seekTime }) => { if (seekTime !== undefined) latest.current.onSeek(seekTime) }],
    ] satisfies Array<[MediaSessionAction, MediaSessionActionHandler]> : []]
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => { try { session.setActionHandler(action, handler) } catch { /* This browser has no such button. */ } }
    for (const [action, handler] of handlers) set(action, handler)
    return () => { for (const [action] of handlers) set(action, null) }
  }, [session, seekable])
}
