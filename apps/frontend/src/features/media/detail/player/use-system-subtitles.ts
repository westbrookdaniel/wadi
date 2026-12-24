import { useEffect, useRef, useState, type RefObject } from 'react'
import type { SubtitleCue } from './subtitle-utils'

/** An iPhone's fullscreen shows the video alone, in the system's own player. Give it the subtitles while it is there, since Wadi's are part of the page. */
export function useSystemSubtitles(videoRef: RefObject<HTMLVideoElement | null>, cues: SubtitleCue[], delay: number) {
  const [away, setAway] = useState(false)
  const track = useRef<TextTrack | null>(null)
  /** What the system has now. Lines arrive while it plays, and taking them all away each time would blink. */
  const lent = useRef(new Map<string, VTTCue>())
  useEffect(() => {
    const video = videoRef.current
    const left = () => setAway(true), back = () => setAway(false)
    video?.addEventListener('webkitbeginfullscreen', left)
    video?.addEventListener('webkitendfullscreen', back)
    return () => { video?.removeEventListener('webkitbeginfullscreen', left); video?.removeEventListener('webkitendfullscreen', back) }
  }, [videoRef])
  const on = away && cues.length > 0
  useEffect(() => {
    if (!on || !videoRef.current) return
    const shown = track.current ??= videoRef.current.addTextTrack('subtitles', 'Wadi'), mine = lent.current
    shown.mode = 'showing'
    return () => {
      for (const cue of mine.values()) shown.removeCue(cue)
      mine.clear()
      shown.mode = 'disabled'
    }
  }, [on, delay, videoRef])
  useEffect(() => {
    const shown = track.current, mine = lent.current
    if (!on || !shown) return
    // Styled files say the same words many times over.
    const wanted = new Map(cues.map(line => [`${line.start} ${line.end} ${line.text}`, line]))
    for (const [key, cue] of mine) if (!wanted.has(key)) { shown.removeCue(cue); mine.delete(key) }
    for (const [key, { start, end, text }] of wanted) {
      if (mine.has(key) || end + delay <= 0) continue
      // The system reads this as WebVTT, where these begin a tag or a code.
      const cue = new VTTCue(Math.max(0, start + delay), end + delay, text.replace(/&/g, '&amp;').replace(/</g, '&lt;'))
      mine.set(key, cue); shown.addCue(cue)
    }
  }, [on, cues, delay])
}
