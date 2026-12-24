import { useEffect, useState } from 'react'
import { buildSubtitleProxyUrl } from '../stream-playback'
import { decodeSubtitles } from './decode-subtitles'
import type { WatchLines } from './state'
import { parseSubtitleText, type SubtitleCue } from './subtitle-utils'

type Track = { url: string; language: string; growing?: boolean; watch?: WatchLines }
/** Far more than any real subtitle file. A link can lead to a whole video, or to something that never ends. */
const largest = 10 * 2 ** 20
/** After this many milliseconds the next file is a better bet. */
const longest = 20_000

async function readBytes(response: Response) {
  const reader = response.body?.getReader(), parts: Uint8Array[] = []
  let size = 0
  for (let part = await reader?.read(); part && !part.done; part = await reader!.read()) {
    size += part.value.length
    if (size > largest) throw new Error('Subtitle file is too large')
    parts.push(part.value)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const part of parts) { bytes.set(part, at); at += part.length }
  return bytes
}

type Result = { url?: string; cues: SubtitleCue[]; failed: boolean }

/** The lines of the subtitle file that is on. */
export function useSubtitleTrack({ url, language = '', growing = false, watch }: Partial<Track> = {}) {
  const [result, setResult] = useState<Result>({ url, cues: [], failed: false })
  if (result.url !== url) setResult({ url, cues: [], failed: false })
  useEffect(() => {
    if (!url) return
    if (watch) return watch(cues => setResult({ url, cues, failed: false }))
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
    const timer = setTimeout(() => controller.abort(), longest)
    void buildSubtitleProxyUrl(url).then(proxy => fetch(proxy, { signal: controller.signal, credentials: 'omit' }))
      .then(async response => {
        if (!response.ok) throw new Error('Subtitle request failed')
        const cues = parseSubtitleText(decodeSubtitles(await readBytes(response), response.headers.get('content-type'), language))
        if (!cancelled) setResult({ url, cues, failed: !cues.length })
      }).catch(() => {
        if (!cancelled) setResult({ url, cues: [], failed: true })
        // Hangs up on a file that is too large, or was refused.
        controller.abort()
      }).finally(() => clearTimeout(timer))
    return () => { cancelled = true; clearTimeout(timer); controller.abort() }
  }, [url, language, growing, watch])
  // Never render the previous language while a new track is loading or off.
  return url && result.url === url ? result : { cues: [], failed: false }
}
