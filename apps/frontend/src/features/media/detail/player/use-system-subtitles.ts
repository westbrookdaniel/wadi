import { useEffect, useRef, useState, type RefObject } from 'react'
import type { SubtitleCue } from './subtitle-utils'

/** An iPhone's fullscreen shows the video alone, in the system's own player. Give it the subtitles while it is there, since Wadi's are part of the page. */
export function useSystemSubtitles(videoRef: RefObject<HTMLVideoElement | null>, cues: SubtitleCue[], delay: number) {
  const [away, setAway] = useState(false)
  const track = useRef<TextTrack | null>(null)
  useEffect(() => {
    const video = videoRef.current
    const left = () => setAway(true), back = () => setAway(false)
    video?.addEventListener('webkitbeginfullscreen', left)
    video?.addEventListener('webkitendfullscreen', back)
    return () => { video?.removeEventListener('webkitbeginfullscreen', left); video?.removeEventListener('webkitendfullscreen', back) }
  }, [videoRef])
  useEffect(() => {
    if (!away || !cues.length || !videoRef.current) return
    const shown = track.current ??= videoRef.current.addTextTrack('subtitles', 'Wadi')
    shown.mode = 'showing'
    for (const { start, end, text } of cues) if (end + delay > 0) shown.addCue(new VTTCue(Math.max(0, start + delay), end + delay, text))
    return () => {
      for (const cue of [...shown.cues ?? []]) shown.removeCue(cue)
      shown.mode = 'disabled'
    }
  }, [away, cues, delay, videoRef])
}
