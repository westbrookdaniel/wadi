import Hls from 'hls.js'
import { useCallback } from 'react'
import { z } from 'zod'
import { desktopBridge } from '@/lib/desktop'
import { useDeviceStore } from '@/store/device-store'
import { outputChannels } from './output-channels'
import { useVideoPlayer, type Playback } from './use-video-player'

const sessionSchema = z.object({ live: z.boolean().default(false), subtitles: z.array(z.object({ id: z.string(), label: z.string(), language: z.string(), forced: z.boolean(), hearing: z.boolean().optional(), text: z.boolean(), url: z.string().nullable() })).default([]), id: z.string(), url: z.url(), duration: z.number(), offset: z.number(), position: z.number().optional(), hasVideo: z.boolean(), hasAudio: z.boolean(), audioTracks: z.array(z.object({ id: z.string(), label: z.string(), language: z.string(), channels: z.number().optional(), kind: z.enum(['commentary', 'description']).optional() })), selectedAudioTrackId: z.string().nullable(), mode: z.enum(['direct', 'remux', 'audio', 'video']) })
// `retry` and `reconnecting` come from desktop versions that can tell a lost session from a bad source.
const reportSchema = z.object({ error: z.string().nullable(), retry: z.boolean().default(false), reconnecting: z.boolean().default(false) })
const hintsSchema = z.object({ proxyHeaders: z.object({ request: z.record(z.string(), z.string()).optional() }).optional() })
/** Codecs this computer decodes itself, so the desktop service can pass them on unconverted. */
function playableCodecs() {
  if (typeof MediaSource === 'undefined') return []
  return Object.entries({
    hevc: 'hvc1.1.6.L153.B0', 'hevc-10': 'hvc1.2.4.L153.B0', 'h264-10': 'avc1.6e0033',
    av1: 'av01.0.12M.08', 'av1-10': 'av01.0.12M.10', vp9: 'vp09.00.51.08', 'vp9-10': 'vp09.02.51.10',
  }).filter(([, codec]) => MediaSource.isTypeSupported(`video/mp4; codecs="${codec}"`)).map(([name]) => name)
}
// Electron puts its own words in front of errors that cross from the main process.
const plainMessage = (error: unknown) => error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '') : 'Could not open stream'

/** Plays through the desktop app's local media service, which repackages or converts what the element cannot take. */
export function useDesktopPlayer({ hints, ...options }: { hints: unknown } & Omit<Parameters<typeof useVideoPlayer>[0], 'open' | 'sourceKey' | 'audioTrackId'>) {
  const conversionEnabled = useDeviceStore(state => state.conversionEnabled)
  const parsed = hintsSchema.safeParse(hints)
  const headers = JSON.stringify(parsed.success ? parsed.data.proxyHeaders?.request ?? {} : {})
  const { source } = options
  const open = useCallback((playback: Playback) => {
    const desktop = desktopBridge()!, { video } = playback
    const id = crypto.randomUUID()
    let heartbeat: ReturnType<typeof setInterval> | undefined, hls: Hls | undefined
    let running = false, broke = false, reconnecting = false, lastHeartbeat = 0, mode: string | undefined
    const received = (value: unknown) => {
      if (playback.cancelled()) return true
      const result = reportSchema.parse(value)
      if (result.error) {
        const lost = result.retry || result.error === 'Playback session ended'
        // Nobody is watching a paused video, so a new session can wait for play or a seek.
        if (lost && playback.rest()) running = false
        else if (!lost || !playback.recover()) playback.fail(result.error)
        return true
      }
      if (result.reconnecting !== reconnecting) { reconnecting = result.reconnecting; playback.update({ reconnecting }) }
      return false
    }
    const report = () => {
      if (playback.cancelled() || !running) return
      lastHeartbeat = Date.now()
      void desktop.media('progress', { id, position: playback.currentPosition() }).then(received).catch(() => playback.fail('Local media service disconnected'))
    }
    /** The player gave up on what it was sent. The service knows whether the source is to blame. */
    const broken = () => {
      if (playback.cancelled() || !mode || broke) return
      broke = true
      void desktop.media('status', id).catch(() => ({ error: null })).then(value => {
        if (received(value)) return
        if (conversionEnabled && mode !== 'video' && !playback.thorough) { playback.tryThorough(); return }
        if (conversionEnabled && playback.recover()) return
        playback.fail(conversionEnabled ? 'This video could not be decoded on this computer.' : 'This stream needs audio or video conversion. Enable conversion in device settings or choose another stream.')
      })
    }
    void desktop.media('start', { id, url: source, headers: JSON.parse(headers), position: playback.position, audio: playback.audio, audioLanguage: playback.audioLanguage, audioChannels: outputChannels(), canPlay: playableCodecs(), speed: playback.speed, forceVideo: conversionEnabled && playback.thorough, conversionEnabled }).then(async value => {
      const result = sessionSchema.parse(value)
      if (playback.cancelled()) { await desktop.media('stop', id); return }
      const direct = result.mode === 'direct'
      let position: number
      try { ({ position } = playback.opened({ ...result, subtitleTracks: result.subtitles, anywhere: direct })) }
      catch (error) { await desktop.media('stop', id); throw error }
      running = true
      mode = result.mode
      if (direct) {
        video.src = result.url
        video.onloadedmetadata = () => { video.currentTime = position; playback.ready() }
      } else {
        // The session begins at the keyframe before the position, so skip the lead-in.
        hls = new Hls({ startPosition: result.live ? 0 : Math.max(0, position - result.offset), liveSyncDurationCount: 1, liveMaxLatencyDurationCount: Infinity, maxBufferLength: 20, backBufferLength: 20, enableWorker: true })
        hls.on(Hls.Events.MANIFEST_PARSED, playback.ready)
        hls.on(Hls.Events.ERROR, (_event, data) => { if (data.fatal) broken() })
        hls.loadSource(result.url)
        hls.attachMedia(video)
      }
      heartbeat = setInterval(report, 5000)
    }).catch((error: unknown) => playback.fail(plainMessage(error)))
    return {
      broken,
      tick: () => { if (Date.now() - lastHeartbeat > 1000) report() },
      close: () => {
        clearInterval(heartbeat)
        hls?.destroy()
        void desktop.media('stop', id).catch(() => {})
      },
    }
  }, [source, headers, conversionEnabled])
  return useVideoPlayer({ ...options, source: desktopBridge() ? source : undefined, sourceKey: JSON.stringify([source, headers]), open })
}
