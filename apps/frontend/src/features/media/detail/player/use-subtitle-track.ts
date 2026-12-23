import { useEffect, useState } from 'react'
import { buildSubtitleProxyUrl } from '../stream-playback'
import { parseSubtitleText, type SubtitleCue } from './subtitle-utils'

export function useSubtitleTrack(url?: string, growing = false) {
  const [result, setResult] = useState<{ url?: string; cues: SubtitleCue[]; error: string | null }>({ url, cues: [], error: null })
  if (result.url !== url) setResult({ url, cues: [], error: null })
  useEffect(() => {
    if (!url) return
    let cancelled = false
    const controller = new AbortController()
    if (growing) {
      let length = 0
      const read = () => fetch(url, { signal: controller.signal })
        .then(response => response.ok ? response.text() : '')
        .then(text => {
          if (cancelled || text.length <= length) return
          length = text.length
          setResult({ url, cues: parseSubtitleText(text), error: null })
        }).catch(() => { /* The next read tries again, and playback reports a lost service. */ })
      void read()
      const timer = setInterval(read, 2000)
      return () => { cancelled = true; clearInterval(timer); controller.abort() }
    }
    void buildSubtitleProxyUrl(url).then(proxy => fetch(proxy, { signal: controller.signal }))
      .then(async response => {
        if (!response.ok) throw new Error('Subtitle request failed')
        const cues = parseSubtitleText(await response.text())
        if (!cues.length) throw new Error('No subtitle cues')
        if (!cancelled) setResult({ url, cues, error: null })
      }).catch(() => {
        if (!cancelled) setResult({ url, cues: [], error: 'Could not load subtitles. Choose another track.' })
      })
    return () => { cancelled = true; controller.abort() }
  }, [url, growing])
  // Never render the previous language while a new track is loading or off.
  return url && result.url === url ? result : { cues: [], error: null }
}
