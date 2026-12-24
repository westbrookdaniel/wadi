import { useEffect, useState } from 'react'
import { buildSubtitleProxyUrl } from '../stream-playback'
import { decodeSubtitles } from './decode-subtitles'
import { parseSubtitleText, type SubtitleCue } from './subtitle-utils'

type Track = { url: string; language: string; growing?: boolean }
type Result = { url?: string; cues: SubtitleCue[]; failed: boolean }

/** The lines of the subtitle file that is on. */
export function useSubtitleTrack({ url, language = '', growing = false }: Partial<Track> = {}) {
  const [result, setResult] = useState<Result>({ url, cues: [], failed: false })
  if (result.url !== url) setResult({ url, cues: [], failed: false })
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
          setResult({ url, cues: parseSubtitleText(text), failed: false })
        }).catch(() => { /* The next read tries again, and playback reports a lost service. */ })
      void read()
      const timer = setInterval(read, 2000)
      return () => { cancelled = true; clearInterval(timer); controller.abort() }
    }
    void buildSubtitleProxyUrl(url).then(proxy => fetch(proxy, { signal: controller.signal }))
      .then(async response => {
        if (!response.ok) throw new Error('Subtitle request failed')
        const cues = parseSubtitleText(decodeSubtitles(new Uint8Array(await response.arrayBuffer()), response.headers.get('content-type'), language))
        if (!cancelled) setResult({ url, cues, failed: !cues.length })
      }).catch(() => {
        if (!cancelled) setResult({ url, cues: [], failed: true })
      })
    return () => { cancelled = true; controller.abort() }
  }, [url, language, growing])
  // Never render the previous language while a new track is loading or off.
  return url && result.url === url ? result : { cues: [], failed: false }
}
