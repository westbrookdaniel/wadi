import type { Input, InputAudioTrack, InputVideoTrack } from 'mediabunny'
import { audioKind } from './tracks'
import { languageName, normalizeLanguage } from './subtitle-utils'
import { FileSubtitles, RECALL_BYTES } from './web-subtitles'

/** Give a dropped connection this long to come back, as the desktop service does. */
const RETRY_MS = 15000
/** A connection that was working and now sends nothing. A provider may need far longer for its first answer. */
const STALLED_MS = 10000, FIRST_ANSWER_MS = 60000

/** Many providers allow only two connections for each viewer. The page has one count, because a video that was left can still be hanging up while the next one opens. */
const MAX_CONNECTIONS = 2
/** How long a provider may still count a connection that was cut off here. */
const HANG_UP_MS = 100
const connections = new Set<AbortController>(), waiting: Array<() => void> = []

/** A reason to show the viewer. It never holds the link, which can be private. */
export class SourceProblem extends Error {
  /** Asking again could help. */
  readonly passing: boolean
  constructor(reason: string, passing = false) { super(reason); this.passing = passing }
}

/** Why a read ended when nobody wants its part of the file any more. */
export const LEFT = new SourceProblem('Playback moved elsewhere')
const lostConnection = () => new SourceProblem('The network connection to the provider failed.', true)
const httpReason = (status: number) => status === 401 || status === 403 ? `The provider refused the link (HTTP ${status}).`
  : status === 404 ? 'The provider could not find the video (HTTP 404).'
    : status === 410 ? 'The link has expired (HTTP 410).'
      : status === 429 ? 'The provider is limiting requests (HTTP 429).'
        : `The provider returned an error (HTTP ${status}).`

export type FileAudio = { id: string; label: string; language: string; default: boolean; kind?: 'commentary' | 'description'; channels?: number; track: InputAudioTrack }
export type OpenFile = {
  /** The type and the tracks, as a browser wants to hear them. */
  container: string
  video: InputVideoTrack | null
  audios: FileAudio[]
  /** How long it lasts and the time its own clock begins at. This can load several megabytes. */
  measure: () => Promise<{ duration: number; start: number }>
  /** Null for a type of file whose subtitles can't be read here. */
  subtitles: FileSubtitles | null
  /** Looks up the subtitles that began before a time and are still on, for the track that is shown. It fetches a few kilobytes at most. */
  recall: (seconds: number) => Promise<void>
  /** The provider can send any part of the file. */
  ranges: boolean
  /** Hangs up on every read under way, which end with `LEFT`. Otherwise a jump waits until megabytes around the old place have come in. */
  leave: () => void
  close: () => void
}

/**
 * Reads the start of a file to see what is in it, and leaves it open for repackaging.
 * Answers 'playlist' for HLS, and 'closed' when the provider does not let web pages read the file at all.
 */
export async function openFile(url: string, { reachable, signal, onReconnecting, subtitles: earlier }: {
  /** This page has read the file before, so a failure now is the connection. */
  reachable: boolean
  signal: AbortSignal
  onReconnecting: (reconnecting: boolean) => void
  /** What was read of its subtitles the last time it was open. */
  subtitles?: FileSubtitles
}): Promise<OpenFile | 'playlist' | 'closed'> {
  const { ALL_FORMATS, HLS, Input, Logging, LogLevel, MATROSKA, UnsupportedInputFormatError, UrlSource, WEBM } = await import('mediabunny')
  // Its messages can name the provider.
  Logging.level = LogLevel.Silent
  let answered = reachable, failingSince = 0, webPage = false, ranges = false
  let closed = false
  let subtitles: FileSubtitles | null = earlier ?? new FileSubtitles()
  const mine = new Set<AbortController>()
  /** The bytes go by the subtitles on their way to the player, unless `pass` takes them. */
  const request = async (link: Parameters<typeof fetch>[0], init?: RequestInit, pass?: (bytes: Uint8Array) => void) => {
    while (connections.size >= MAX_CONNECTIONS) await new Promise<void>(resolve => waiting.push(resolve))
    if (closed || init?.signal?.aborted) { waiting.shift()?.(); throw new SourceProblem('Playback closed') }
    const controller = new AbortController()
    const finished = () => { mine.delete(controller); if (connections.delete(controller)) waiting.shift()?.() }
    connections.add(controller); mine.add(controller)
    controller.signal.addEventListener('abort', () => setTimeout(finished, HANG_UP_MS))
    const stop = () => controller.abort(init?.signal?.reason)
    init?.signal?.addEventListener('abort', stop)
    /** Abandons the connection when a wait for it takes too long. */
    const within = async <T>(ms: number, wait: Promise<T>) => {
      const timer = setTimeout(() => controller.abort(new SourceProblem('The provider took too long to respond.', true)), ms)
      try { return await wait } finally { clearTimeout(timer) }
    }
    // Older browsers give a reason of their own for a connection that was cut off here.
    const failed = (error: unknown) => { const { aborted, reason } = controller.signal; controller.abort(); throw aborted ? reason : error }
    const response = await within(answered ? STALLED_MS : FIRST_ANSWER_MS, fetch(link, { ...init, signal: controller.signal })).catch(failed)
    answered = true
    if (!response.ok) { controller.abort(); throw new SourceProblem(httpReason(response.status), response.status >= 500 || response.status === 429) }
    const partial = response.status === 206
    if (!pass) ranges = partial
    webPage = /^text\/html/i.test(response.headers.get('Content-Type') ?? '')
    const reader = response.body!.getReader()
    let at = partial ? Number(/^bytes=(\d+)/.exec(new Headers(init?.headers).get('Range') ?? '')?.[1] ?? 0) : 0
    const body = new ReadableStream<Uint8Array>({
      async pull(out) {
        const { done, value } = await within(STALLED_MS, reader.read()).catch(failed)
        if (done) { finished(); out.close(); return }
        if (failingSince) { failingSince = 0; onReconnecting(false) }
        if (pass) pass(value)
        else subtitles?.pass(at, value)
        at += value.length
        out.enqueue(value)
      },
      cancel: () => controller.abort(),
    }, { highWaterMark: 0 })
    return Object.defineProperty(response, 'body', { value: body })
  }
  const input: Input = new Input({
    formats: ALL_FORMATS,
    source: new UrlSource(url, {
      fetchFn: (link, init) => request(link, init),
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
  // Disposing leaves a request that is still being tried again, so hang up on everything here as well.
  const close = () => { closed = true; input.dispose(); for (const controller of mine) controller.abort() }
  signal.addEventListener('abort', close)
  let lookUp: AbortController | undefined
  // Without byte ranges there is one connection for the whole file.
  const leave = () => { lookUp?.abort(LEFT); if (ranges) for (const controller of mine) controller.abort(LEFT) }
  try {
    const format = await input.getFormat()
    if (format === HLS) { close(); return 'playlist' }
    if (format !== MATROSKA && format !== WEBM) subtitles = null
    const [video, tracks] = await Promise.all([input.getPrimaryVideoTrack(), input.getAudioTracks()])
    if (!video && !tracks.length) throw new SourceProblem('The provider did not return a readable video.')
    const audios = await Promise.all(tracks.map(async (track): Promise<FileAudio> => {
      const [language, name, disposition, channels] = await Promise.all([track.getLanguageCode(), track.getName(), track.getDisposition(), track.getNumberOfChannels().catch(() => undefined)])
      const named = audioKind({ id: '', language, label: name ?? '' })
      return {
        id: String(track.id), language, track, default: disposition.default,
        label: `${languageName(language)}${name ? ` · ${name}` : ''}`,
        channels, kind: disposition.commentary ? 'commentary' : disposition.visuallyImpaired ? 'description' : named === 'main' ? undefined : named,
      }
    }))
    const measure = async () => {
      const start = await input.getFirstTimestamp()
      return { start, duration: (await input.getDurationFromMetadata() ?? await input.computeDuration()) - start }
    }
    const recall = async (seconds: number) => {
      lookUp?.abort(LEFT)
      if (!ranges) return
      // Also ends one that still waits for its turn, or it would go before the picture of the next jump.
      const { signal } = lookUp = new AbortController()
      for (const mark of subtitles?.before(seconds) ?? []) {
        const bytes = new Uint8Array(RECALL_BYTES)
        let filled = 0
        const response = await request(url, { signal, headers: { Range: `bytes=${mark.at}-${mark.at + RECALL_BYTES - 1}` } }, value => { if (filled < RECALL_BYTES) bytes.set(value.subarray(0, RECALL_BYTES - filled), filled); filled += value.length })
        const reader = response.body!.getReader()
        // A provider may send more than it was asked for.
        if (response.status === 206) while (filled <= RECALL_BYTES && !(await reader.read()).done);
        void reader.cancel()
        subtitles?.recall(mark, bytes.subarray(0, filled))
      }
    }
    return { container: format.mimeType, video, audios, subtitles, recall, measure, ranges, leave, close }
  } catch (error) {
    close()
    if (error instanceof UnsupportedInputFormatError) throw new SourceProblem(webPage ? 'The provider sent a web page instead of a video.' : 'This browser cannot decode this type of file.')
    if (error instanceof SourceProblem) throw error
    if (!answered) return 'closed'
    throw readProblem(error)
  }
}

/** What to take off a file's times when its clock begins at `start`. A picture often begins a few frames in, and that is no reason to move it. */
export const clockShift = (start: number) => Math.abs(start) > .5 ? start : 0

/** Turns whatever went wrong while reading into a reason to show. */
export function readProblem(error: unknown) {
  if (error instanceof SourceProblem) return error
  if (error instanceof TypeError || error instanceof DOMException && ['NetworkError', 'AbortError', 'TimeoutError'].includes(error.name)) return lostConnection()
  // The rest of these come from the parts of the browser that decode and play.
  return error instanceof DOMException ? new SourceProblem('This video could not be decoded in this browser.') : new SourceProblem('The provider did not return a readable video.')
}

/** Best first: the viewer's language, then the file's own default, and commentary or a description only as a last resort. The desktop service picks the same way. */
export function rankAudio(audios: FileAudio[], id: string | null, language: string | null) {
  const spoken = (code: string) => normalizeLanguage(code).split('-')[0]
  const score = (audio: FileAudio) => (audio.id === id ? 8 : 0) + (audio.kind ? 0 : 4)
    + (language && spoken(audio.language) === spoken(language) ? 2 : 0) + (audio.default ? 1 : 0)
  const [best, ...rest] = [...audios].sort((a, b) => score(b) - score(a))
  if (!best) return []
  // Films often carry the same sound twice, once in a format that plays anywhere.
  return [best, ...rest.filter(audio => audio.kind === best.kind && spoken(audio.language) === spoken(best.language))]
}
