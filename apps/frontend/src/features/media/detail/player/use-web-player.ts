import Hls from 'hls.js'
import { useCallback, useEffect, useRef } from 'react'
import { desktopBridge } from '@/lib/desktop'
import { languageName } from './subtitle-utils'
import { useVideoPlayer, type Engine, type Playback } from './use-video-player'
import { planAudio, repackage, videoType } from './web-remux'
import { clockShift, openFile, rankAudio, readProblem, SourceProblem, type OpenFile } from './web-source'
import type { FileSubtitles } from './web-subtitles'

const HLS_TYPE = 'application/vnd.apple.mpegurl'
/** A video that plays nothing for this long has lost its connection. */
const STALLED_SECONDS = 10
const UNDECODED = 'This video could not be decoded in this browser.'
const NO_SOUND = 'This video has no sound this browser can play.'
const NO_CONNECTION = 'The network connection to the provider failed.'

type AudioTrackListLike = { length: number; [index: number]: { id: string; label: string; language: string; kind?: string; enabled: boolean } }
type BrowserVideo = HTMLVideoElement & { audioTracks?: AudioTrackListLike; webkitAudioDecodedByteCount?: number; mozHasAudio?: boolean }

/** Seconds that have really played, however often someone jumped. */
function secondsPlayed({ played }: HTMLVideoElement) {
  let seconds = 0
  for (let i = 0; i < played.length; i++) seconds += played.end(i) - played.start(i)
  return seconds
}

/** File types a browser says it has no reader for at all. */
function unreadable(video: HTMLVideoElement, url: string, name = '') {
  const extension = /\.(mkv|avi|wmv|flv|m2ts|ts|mov)$/i.exec(url.split(/[?#]/)[0])?.[1] ?? /\.(mkv|avi|wmv|flv|m2ts|ts|mov)\b/i.exec(name)?.[1]
  const type = { mkv: 'video/x-matroska', avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv', flv: 'video/x-flv', m2ts: 'video/mp2t', ts: 'video/mp2t', mov: 'video/quicktime' }[extension?.toLowerCase() ?? '']
  return Boolean(type) && !video.canPlayType(type!)
}

/** The words browsers use for these. */
const nativeKinds: Record<string, 'commentary' | 'description' | undefined> = { commentary: 'commentary', descriptions: 'description', 'main-desc': 'description' }
const soundNames: Record<string, string> = { A_TRUEHD: 'Dolby TrueHD', dts: 'DTS', ac3: 'Dolby Digital', eac3: 'Dolby Digital Plus' }

/**
 * Plays in the browser alone, always through a video element. The browser takes the link itself when it can.
 * Otherwise the file is repackaged here as it downloads, which needs a provider that lets web pages read it.
 */
export function useWebPlayer(options: Omit<Parameters<typeof useVideoPlayer>[0], 'open' | 'sourceKey'>) {
  const { source, providerStream } = options
  const provider = useRef(providerStream)
  useEffect(() => { provider.current = providerStream }, [providerStream])
  /** What earlier tries at this source learned, so that none of them has to be repeated. */
  const learned = useRef<{ url?: string; readable?: boolean; played?: boolean; subtitles?: FileSubtitles; /** Leave it to the browser, without the subtitles inside. */ plain?: boolean }>({})
  /**
   * Films that failed over their sound. Whoever asks for one again would rather have it as it is: without a sound, since a browser
   * cannot tell one it left out from one that was never there, or in another language.
   */
  const silent = useRef(new Set<string>())
  // Ready by the time the place to resume from is known.
  useEffect(() => { if (!desktopBridge()) void import('mediabunny').catch(() => { /* Opening the file asks again. */ }) }, [])
  const open = useCallback((playback: Playback): Engine => {
    const { video } = playback, url = source!
    if (learned.current.url !== url) learned.current = { url }
    const memory = learned.current
    let engine: Partial<Engine> = {}, file: OpenFile | undefined, watch: ReturnType<typeof setInterval> | undefined
    const stop = new AbortController()
    const cleanups: Array<() => void> = [() => stop.abort()]
    const close = () => {
      clearInterval(watch)
      for (const cleanup of cleanups.splice(0)) cleanup()
      file?.close()
    }
    let over = false, spare = false
    const fail = (reason: string, passing = false) => {
      if (over || playback.cancelled()) return
      over = true
      // It was only repackaged for its subtitles, and the browser can still play it. A lost connection would be no better there.
      if (spare && !passing) { memory.plain = true; playback.reopen(); return }
      playback.fail(reason)
      // Behind a failure screen nothing may keep the provider busy. The next source keeps the last picture until it has its own, so leave a moment to copy that.
      const timer = setTimeout(() => { close(); video.removeAttribute('src'); video.load() }, 1000)
      cleanups.push(() => clearTimeout(timer))
    }
    /** The connection is gone. A paused video stays as it is until someone wants more of it. */
    const lost = (reason: string, passing = false) => {
      if (playback.cancelled() || playback.rest()) return
      // Trying again offline only puts off saying so.
      if (!navigator.onLine || !playback.recover()) fail(reason, passing || !navigator.onLine)
    }

    /** Hands the link to the browser. Without `known`, the element itself is the only one who can say what is inside. */
    const direct = (known?: { file: OpenFile; audioId: string | null }) => {
      let failed = false, checked = known?.audioId === null, still = 0, last = '', reconnecting = false
      video.disableRemotePlayback = false
      const again = () => {
        playback.update({ reconnecting: true })
        // The next try begins with the same link, so give the connection a moment first.
        const timer = setTimeout(() => lost(NO_CONNECTION), navigator.onLine ? 3000 : 0)
        cleanups.push(() => clearTimeout(timer))
      }
      engine = {
        broken: () => {
          if (failed) return
          failed = true
          const code = video.error?.code
          if (known) {
            if (code === MediaError.MEDIA_ERR_NETWORK) again()
            else playback.tryThorough()
            return
          }
          if (memory.played && code !== MediaError.MEDIA_ERR_DECODE) again()
          else if (code === MediaError.MEDIA_ERR_NETWORK) fail(NO_CONNECTION)
          else if (!code || code === MediaError.MEDIA_ERR_DECODE || unreadable(video, url, provider.current?.behaviorHints && String((provider.current.behaviorHints as { filename?: unknown }).filename ?? ''))) fail(code || !video.videoWidth ? UNDECODED : NO_CONNECTION)
          else if (url.startsWith('http:') && location.protocol === 'https:') fail('The browser blocked this link because it is not secure.')
          else fail('The provider could not be reached, or did not send a video this browser can decode.')
        },
        tick: () => {
          memory.played = true
          if (!known) memory.readable = false
          if (checked || video.paused || secondsPlayed(video) < 4) return
          checked = true
          // Browsers leave out sound they cannot decode without saying so, and only these two let a page find out.
          const { webkitAudioDecodedByteCount, mozHasAudio } = video as BrowserVideo
          if (webkitAudioDecodedByteCount !== 0 && mozHasAudio !== false) return
          // Nobody wants a silent film, so this counts as not playing at all.
          if (known) playback.tryThorough()
          else if (silent.current.has(url)) playback.update({ warning: NO_SOUND })
          else { silent.current.add(url); fail(NO_SOUND) }
        },
        // Asking for the only sound there is changes nothing.
        setAudio: id => Boolean(known) && (id === null || id === known?.audioId),
      }
      video.onloadedmetadata = () => {
        if (playback.cancelled()) return
        try {
          const live = video.duration === Infinity
          const { position } = playback.opened(known
            ? { offset: 0, live: false, anywhere: true, duration: video.duration, hasVideo: Boolean(known.file.video), subtitleTracks: known.file.subtitles?.tracks.filter(item => !item.text), ...audioState(known.file, known.audioId) }
            : { offset: 0, live, anywhere: !live, duration: live ? 0 : video.duration, hasVideo: true, hasAudio: true, audioTracks: [], selectedAudioTrackId: null })
          if (position && !live) video.currentTime = Math.min(position, Math.max(0, video.duration - 3))
          playback.ready()
        } catch (error) { fail((error as Error).message) }
      }
      watch = setInterval(() => {
        const moment = `${video.currentTime} ${video.buffered.length && video.buffered.end(video.buffered.length - 1)}`
        still = memory.played && !video.paused && video.readyState < 3 && !failed && moment === last ? still + 1 : 0
        last = moment
        if (reconnecting !== still >= 5) { reconnecting = !reconnecting; playback.update({ reconnecting }) }
        if (still >= STALLED_SECONDS) { failed = true; lost('The provider took too long to respond.') }
      }, 1000)
      video.src = url
    }

    const playlist = () => {
      const native = Boolean(video.canPlayType(HLS_TYPE))
      // Safari plays HLS better than a script can, and needs no permission from the provider.
      if (native && ('audioTracks' in video || !Hls.isSupported())) { nativePlaylist(); return }
      const hls = new Hls({ startPosition: playback.position || -1, maxBufferLength: 30, backBufferLength: 20 })
      cleanups.push(() => hls.destroy())
      const tracks = () => ({
        audioTracks: hls.audioTracks.map((track, index) => ({ id: String(index), label: track.name, language: track.lang ?? 'und', channels: parseInt(track.channels ?? '') || undefined, kind: /describes-video/.test(track.characteristics ?? '') ? 'description' as const : undefined })),
        selectedAudioTrackId: hls.audioTracks.length ? String(Math.max(0, hls.audioTrack)) : null,
      })
      const choose = (id: string | null, language: string | null) => {
        const list = hls.audioTracks, spoken = language ? list.findIndex(track => languageName(track.lang ?? 'und') === languageName(language)) : -1
        const next = id !== null && list[Number(id)] ? Number(id) : spoken >= 0 ? spoken : Math.max(0, list.findIndex(track => track.default))
        if (list.length && next !== hls.audioTrack) hls.audioTrack = next
        return next
      }
      let opened = false, repaired = false
      hls.on(Hls.Events.LEVEL_LOADED, (_event, { details }) => {
        if (opened || playback.cancelled()) return
        opened = true
        memory.played = true
        choose(playback.audio, playback.audioLanguage)
        try {
          playback.opened({ offset: 0, live: details.live, anywhere: !details.live, duration: details.live ? 0 : details.totalduration, hasVideo: true, hasAudio: true, ...tracks() })
          playback.ready()
        } catch (error) { fail((error as Error).message) }
      })
      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, () => { if (opened) playback.update(tracks()) })
      hls.on(Hls.Events.ERROR, (_event, { fatal, type, response }) => {
        if (!fatal || playback.cancelled()) return
        if (type === Hls.ErrorTypes.MEDIA_ERROR && !repaired) { repaired = true; hls.recoverMediaError(); return }
        if (type !== Hls.ErrorTypes.NETWORK_ERROR) { fail(UNDECODED); return }
        // Not even an answer means the provider keeps web pages out, which the browser's own player does not mind.
        if (!opened && !response?.code && native) { hls.destroy(); nativePlaylist(); return }
        if (opened) lost(NO_CONNECTION)
        else fail(response?.code ? `The provider returned an error (HTTP ${response.code}).` : 'The provider could not be reached.')
      })
      hls.loadSource(url)
      hls.attachMedia(video)
      engine = {
        // Hls.js reports these itself, after trying to repair them.
        broken: () => {},
        setAudio: (id, language) => { const next = choose(id, language); playback.update({ selectedAudioTrackId: String(next) }); return true },
      }
    }
    const nativePlaylist = () => {
      direct()
      const list = (video as BrowserVideo).audioTracks
      if (!list) return
      const tracks = () => Array.from({ length: list.length }, (_, index) => list[index])
      const choose = (id: string | null, language: string | null) => {
        const chosen = tracks().find(track => track.id === id) ?? tracks().find(track => language && languageName(track.language) === languageName(language)) ?? tracks()[0]
        if (!chosen) return
        for (const track of tracks()) if (track.enabled !== (track === chosen)) track.enabled = track === chosen
        playback.update({ audioTracks: tracks().map(track => ({ id: track.id, label: track.label, language: track.language || 'und', kind: nativeKinds[track.kind ?? ''] })), selectedAudioTrackId: chosen.id })
      }
      const loaded = () => { choose(playback.audio, playback.audioLanguage) }
      video.addEventListener('loadeddata', loaded, { once: true })
      cleanups.push(() => video.removeEventListener('loadeddata', loaded))
      engine.setAudio = (id, language) => { choose(id, language); return true }
    }

    const run = async () => {
      if (/\.m3u8?$/i.test(url.split(/[?#]/)[0])) { playlist(); return }
      const opened = memory.readable === false ? 'closed' : await openFile(url, {
        reachable: Boolean(memory.readable), signal: stop.signal,
        onReconnecting: reconnecting => playback.update({ reconnecting }), subtitles: memory.subtitles,
      })
      if (typeof opened === 'object') file = opened
      if (playback.cancelled()) { file?.close(); return }
      if (opened === 'closed') { direct(); return }
      memory.readable = true
      if (opened === 'playlist') { playlist(); return }
      const { video: track, audios, container, ranges, subtitles } = opened
      memory.subtitles = subtitles ?? undefined
      const wanted = rankAudio(audios, playback.audio, playback.audioLanguage)
      const names = [...(track ? [track] : []), ...audios.map(audio => audio.track)].map(item => item.getCodecParameterString())
      const codecs = (await Promise.all(names)).map(name => name ?? 'unknown')
      const picture = track && await videoType(track)
      // Browsers give no choice between sound tracks, and need byte ranges to start partway. They also keep what they read to themselves,
      // so subtitles in the file are a reason to repackage it, where that works.
      const native = !playback.thorough && ranges && audios.length <= 1 && video.canPlayType(`${container}; codecs="${codecs.join(', ')}"`)
      if (native && (memory.plain || !(subtitles?.tracks.some(item => item.text) && (picture || !track) && (!wanted.length || await planAudio(wanted[0].track))))) {
        // One connection at a time: the browser opens its own.
        opened.close()
        if (!playback.cancelled()) direct({ file: opened, audioId: wanted[0]?.id ?? null })
        return
      }
      spare = Boolean(native)
      if (track && !picture) throw new SourceProblem(`This browser can't decode the picture in this video (${(await track.getCodec())?.toUpperCase() ?? 'unknown format'}).`)
      // The length can be at the far end of the file, so ask for it while the decoders load.
      const measured = opened.measure()
      measured.catch(() => { /* Reported below, unless the sound is the better reason. */ })
      let sound = null, heard = wanted[0]
      // Another source may well have the right language, so the wrong one waits until someone asks again.
      const others = silent.current.has(url) ? audios.filter(audio => !audio.kind && !wanted.includes(audio)) : []
      for (const audio of [...wanted, ...others]) { sound = await planAudio(audio.track); if (sound) { heard = audio; break } }
      if (playback.cancelled()) return
      if (wanted.length && !sound) {
        silent.current.add(url)
        const id = await wanted[0].track.getCodec() ?? String(await wanted[0].track.getInternalCodecId())
        throw new SourceProblem(`This browser can't decode the sound in this video (${soundNames[id] ?? id}).`)
      }
      const { start, duration } = await measured
      if (playback.cancelled()) return
      if (subtitles) subtitles.shift = clockShift(start)
      let position: number
      try { ({ position } = playback.opened({ offset: 0, live: false, anywhere: false, duration, hasVideo: Boolean(track), subtitleTracks: subtitles?.tracks, ...audioState(opened, heard?.id ?? null) })) }
      catch (error) { spare = false; fail((error as Error).message); return }
      if (others.includes(heard)) playback.update({ warning: "This browser can't play the usual sound of this video, so this is another language." })
      memory.played = true
      let failure: SourceProblem | undefined
      const media = await repackage({
        video, track, start, duration, picture, audio: sound, position: Math.min(position, Math.max(0, duration - 3)),
        leave: opened.leave, onFailed: problem => { failure ??= problem },
      })
      cleanups.push(media.close)
      if (playback.cancelled()) { media.close(); return }
      /** What is already loaded plays on, and often the connection is back before it runs out. */
      let hole = 0, stuck = 0
      /** Someone just went elsewhere in the film, and subtitles from before that place may still be on. The picture comes first. */
      let arrived = true
      watch = setInterval(() => {
        // Some files have a moment without sound or picture, and browsers wait at one forever.
        hole = video.readyState < 3 && media.resumesAt() ? hole + 1 : 0
        if (hole >= 3) { hole = 0; video.currentTime = media.resumesAt() }
        if (arrived && subtitles?.watched && media.ahead() > 2) { arrived = false; void opened.recall(playback.currentPosition()).catch(() => { /* The next line comes anyway. */ }) }
        stuck = media.stuck() ? stuck + 1 : 0
        if (stuck >= 8) { clearInterval(watch); lost(UNDECODED); return }
        if (!failure || media.ahead() > .5 && playback.playing()) return
        clearInterval(watch)
        lost(failure.message, failure.passing)
      }, 250)
      let choice = 0
      engine = {
        broken: () => { if (!playback.recover()) fail(UNDECODED) },
        seek: seconds => { if (failure) return false; arrived = true; media.seek(seconds); return true },
        setAudio: (id, language) => {
          if (failure) return false
          const request = ++choice, before = heard
          const next = rankAudio(audios, id, language)[0]
          if (next.id === before?.id) { playback.update({ selectedAudioTrackId: next.id, refusedAudioTrackId: undefined }); return true }
          playback.update({ selectedAudioTrackId: next.id, refusedAudioTrackId: null })
          void planAudio(next.track).then(plan => {
            if (request !== choice || playback.cancelled()) return
            if (plan) { heard = next; media.setAudio(plan); playback.update({ warning: null, refusedAudioTrackId: undefined }) }
            else playback.update({ selectedAudioTrackId: before?.id ?? null, refusedAudioTrackId: next.id })
          })
          return true
        },
      }
      playback.ready()
    }
    void run().catch((error: unknown) => {
      if (playback.cancelled()) return
      const { message, passing } = readProblem(error)
      fail(message, passing)
    })
    return {
      broken: () => engine.broken?.(),
      tick: () => engine.tick?.(),
      seek: seconds => engine.seek?.(seconds) ?? false,
      setAudio: (id, language) => engine.setAudio?.(id, language) ?? false,
      close,
    }
  }, [source])
  return useVideoPlayer({ ...options, open })
}

const audioState = (file: OpenFile, selectedAudioTrackId: string | null) => ({
  hasAudio: file.audios.length > 0,
  audioTracks: file.audios.map(({ id, label, language, kind, channels }) => ({ id, label, language, kind, channels })),
  selectedAudioTrackId,
})
