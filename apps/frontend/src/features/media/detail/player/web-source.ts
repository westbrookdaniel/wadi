import type { Input, InputAudioTrack, InputVideoTrack } from 'mediabunny'
import { languageName, normalizeLanguage } from './subtitle-utils'

/** Give a dropped connection this long to come back, as the desktop service does. */
const RETRY_MS = 15000
/** A connection that was working and now sends nothing. A provider may need far longer for its first answer. */
const STALLED_MS = 10000, FIRST_ANSWER_MS = 60000

/** Many providers allow only two connections for each viewer. */
const MAX_CONNECTIONS = 2

/** A reason to show the viewer. It never holds the link, which can be private. */
export class SourceProblem extends Error {
  /** Asking again could help. */
  readonly passing: boolean
  constructor(reason: string, passing = false) { super(reason); this.passing = passing }
}

const lostConnection = () => new SourceProblem('The network connection to the provider failed.', true)
const httpReason = (status: number) => status === 401 || status === 403 ? `The provider refused the link (HTTP ${status}).`
  : status === 404 ? 'The provider could not find the video (HTTP 404).'
    : status === 410 ? 'The link has expired (HTTP 410).'
      : status === 429 ? 'The provider is limiting requests (HTTP 429).'
        : `The provider returned an error (HTTP ${status}).`

export type FileAudio = { id: string; label: string; language: string; default: boolean; commentary: boolean; track: InputAudioTrack }
export type OpenFile = {
  /** The type and the tracks, as a browser wants to hear them. */
  container: string
  video: InputVideoTrack | null
  audios: FileAudio[]
  /** How long it lasts and the time its own clock begins at. This can load several megabytes. */
  measure: () => Promise<{ duration: number; start: number }>
  /** The provider can send any part of the file. */
  ranges: boolean
  close: () => void
}

/**
 * Reads the start of a file to see what is in it, and leaves it open for repackaging.
 * Answers 'playlist' for HLS, and 'closed' when the provider does not let web pages read the file at all.
 */
export async function openFile(url: string, { reachable, signal, onReconnecting }: {
  /** This page has read the file before, so a failure now is the connection. */
  reachable: boolean
  signal: AbortSignal
  onReconnecting: (reconnecting: boolean) => void
}): Promise<OpenFile | 'playlist' | 'closed'> {
  const { ALL_FORMATS, HLS, Input, Logging, LogLevel, UnsupportedInputFormatError, UrlSource } = await import('mediabunny')
  // Its messages can name the provider.
  Logging.level = LogLevel.Silent
  let answered = reachable, failingSince = 0, webPage = false, ranges = false
  const connections = new Set<AbortController>(), waiting: Array<() => void> = []
  const request: typeof fetch = async (link, init) => {
    while (connections.size >= MAX_CONNECTIONS) await new Promise<void>(resolve => waiting.push(resolve))
    const controller = new AbortController()
    const finished = () => { if (connections.delete(controller)) waiting.shift()?.() }
    connections.add(controller)
    controller.signal.addEventListener('abort', finished)
    const stop = () => controller.abort(init?.signal?.reason)
    if (init?.signal?.aborted) stop()
    init?.signal?.addEventListener('abort', stop)
    /** Abandons the connection when a wait for it takes too long. */
    const within = async <T>(ms: number, wait: Promise<T>) => {
      const timer = setTimeout(() => controller.abort(new SourceProblem('The provider took too long to respond.', true)), ms)
      try { return await wait } finally { clearTimeout(timer) }
    }
    const response = await within(answered ? STALLED_MS : FIRST_ANSWER_MS, fetch(link, { ...init, signal: controller.signal })).catch(error => { finished(); throw error })
    answered = true
    if (!response.ok) { controller.abort(); throw new SourceProblem(httpReason(response.status), response.status >= 500 || response.status === 429) }
    ranges = response.status === 206
    webPage = /^text\/html/i.test(response.headers.get('Content-Type') ?? '')
    const reader = response.body!.getReader()
    const body = new ReadableStream<Uint8Array>({
      async pull(out) {
        const { done, value } = await within(STALLED_MS, reader.read()).catch(error => { finished(); throw error })
        if (done) { finished(); out.close(); return }
        if (failingSince) { failingSince = 0; onReconnecting(false) }
        out.enqueue(value)
      },
      cancel: reason => { finished(); return reader.cancel(reason) },
    }, { highWaterMark: 0 })
    return Object.defineProperty(response, 'body', { value: body })
  }
  const input: Input = new Input({
    formats: ALL_FORMATS,
    source: new UrlSource(url, {
      fetchFn: request,
      // Picture and sound are read a few seconds apart, and both need to find their part here.
      maxCacheSize: 64 * 2 ** 20,
      getRetryDelay: (_attempts, error) => {
        if (!answered || error instanceof SourceProblem && !error.passing) return null
        failingSince ||= Date.now()
        const failing = Date.now() - failingSince
        if (failing > RETRY_MS) return null
        onReconnecting(true)
        return failing < 2000 ? .5 : 2
      },
      // The next read reports it.
      handleUnhandledError: () => {},
    }),
  })
  signal.addEventListener('abort', () => input.dispose())
  try {
    const format = await input.getFormat()
    if (format === HLS) { input.dispose(); return 'playlist' }
    const [video, tracks] = await Promise.all([input.getPrimaryVideoTrack(), input.getAudioTracks()])
    if (!video && !tracks.length) throw new SourceProblem('The provider did not return a readable video.')
    const audios = await Promise.all(tracks.map(async (track): Promise<FileAudio> => {
      const [language, name, disposition] = await Promise.all([track.getLanguageCode(), track.getName(), track.getDisposition()])
      return {
        id: String(track.id), language, track, default: disposition.default,
        label: `${languageName(language)}${name ? ` · ${name}` : ''}`,
        commentary: disposition.commentary || disposition.visuallyImpaired || /commentary|descriptive|audio description/i.test(name ?? ''),
      }
    }))
    const measure = async () => {
      const start = await input.getFirstTimestamp()
      return { start, duration: (await input.getDurationFromMetadata() ?? await input.computeDuration()) - start }
    }
    return { container: format.mimeType, video, audios, measure, ranges, close: () => input.dispose() }
  } catch (error) {
    input.dispose()
    if (error instanceof UnsupportedInputFormatError) throw new SourceProblem(webPage ? 'The provider sent a web page instead of a video.' : 'This browser cannot decode this type of file.')
    if (error instanceof SourceProblem) throw error
    if (!answered) return 'closed'
    throw readProblem(error)
  }
}

/** Turns whatever went wrong while reading into a reason to show. */
export function readProblem(error: unknown) {
  if (error instanceof SourceProblem) return error
  return error instanceof TypeError || error instanceof DOMException ? lostConnection() : new SourceProblem('The provider did not return a readable video.')
}

/** Best first: the viewer's language, then the file's own default, and commentary only as a last resort. The desktop service picks the same way. */
export function rankAudio(audios: FileAudio[], id: string | null, language: string | null) {
  const spoken = (code: string) => normalizeLanguage(code).split('-')[0]
  const score = (audio: FileAudio) => (audio.id === id ? 8 : 0) + (audio.commentary ? 0 : 4)
    + (language && spoken(audio.language) === spoken(language) ? 2 : 0) + (audio.default ? 1 : 0)
  const [best, ...rest] = [...audios].sort((a, b) => score(b) - score(a))
  if (!best) return []
  // Films often carry the same sound twice, once in a format that plays anywhere.
  return [best, ...rest.filter(audio => audio.commentary === best.commentary && spoken(audio.language) === spoken(best.language))]
}
