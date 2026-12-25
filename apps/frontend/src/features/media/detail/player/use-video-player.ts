import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useDeviceStore } from '@/store/device-store'
import { placeholderReason } from '../provider-status'
import type { PlayableStream } from '../types'
import { initialPlayerState, type PlayerState } from './state'
import { normalizeLanguage } from './subtitle-utils'

const OFFLINE = 'This computer is offline.'

/** What an engine found once the source was open. Times are in the film, and `offset` is where the element's clock starts. */
type OpenedMedia = Pick<PlayerState, 'duration' | 'hasVideo' | 'hasAudio' | 'audioTracks' | 'selectedAudioTrackId' | 'subtitleTracks'> & {
  offset: number
  live: boolean
  /** Where to begin, when that is not the position that was asked for. */
  position?: number
  /** The element can reach any time by itself, buffered or not. */
  anywhere: boolean
}

/** One try at playing a source. A seek, a lost connection or a change of audio may start another at the same position. */
export type Playback = {
  video: HTMLVideoElement
  position: number
  audio: string | null
  audioLanguage: string | null
  speed: number
  /** The plain way did not work for this source, so use the thorough one. */
  thorough: boolean
  cancelled: () => boolean
  playing: () => boolean
  currentPosition: () => number
  /** Reports what is in the source. Throws when it is a provider's notice instead of the video. */
  opened: (media: OpenedMedia) => { position: number }
  ready: () => void
  update: (patch: Partial<PlayerState>) => void
  fail: (reason: string) => void
  /** Picks up at the same position without a failure on screen. False when that keeps happening. */
  recover: () => boolean
  tryThorough: () => void
  /** Opens the source again at the same position. The engine goes about it in another way. */
  reopen: () => void
  /** Leaves a paused video on screen after its source is gone. Play or a seek opens it again. */
  rest: () => boolean
}

export type Engine = {
  close: () => void
  /** The element could not play what it was given. */
  broken: () => void
  tick?: () => void
  /** Moves outside what is buffered without opening the source again. */
  seek?: (seconds: number) => boolean
  setAudio?: (id: string | null, language: string | null) => boolean
}

/** Everything a viewer notices about playback, the same for each engine that can feed the video element. */
export function useVideoPlayer({ open, videoRef, source, sourceKey = source, savedPosition, watched, onProgressCommit, onEnded, autoPlay = true, providerStream, onTeardown, audioLanguage = null, audioTrackId = null }: {
  /** Starts feeding the element. A new function opens the source again. */
  open: (playback: Playback) => Engine
  videoRef: RefObject<HTMLVideoElement | null>
  source?: string
  /** Everything that makes this source different from the one before. */
  sourceKey?: string
  savedPosition: number
  watched: boolean
  onProgressCommit: (position: number, duration: number) => void
  onEnded?: () => void
  autoPlay?: boolean
  providerStream?: PlayableStream
  onTeardown?: () => void
  audioLanguage?: string | null
  /** The track to begin with, when it is known before the source opens. */
  audioTrackId?: string | null
}) {
  const [state, setState] = useState<PlayerState>(initialPlayerState)
  const stateRef = useRef(state)
  const start = watched ? 0 : savedPosition
  const latest = useRef({ start, autoPlay, audioTrackId, providerStream, onProgressCommit, onEnded, onTeardown })
  useEffect(() => { latest.current = { start, autoPlay, audioTrackId, providerStream, onProgressCommit, onEnded, onTeardown } })
  const position = useRef(start)
  const started = useRef(false)
  const audio = useRef<string | null>(null)
  const language = useRef(audioLanguage)
  const sentLanguage = useRef(audioLanguage)
  useEffect(() => { language.current = audioLanguage }, [audioLanguage])
  const recoveries = useRef({ count: 0, at: 0 })
  const speed = useRef(1)
  const thorough = useRef(false)
  const playing = useRef(autoPlay)
  const engine = useRef<Engine | null>(null)
  /** `finished` is a seek to the very end. The element stays where it was, since there is nothing there to play. */
  const session = useRef<{ offset: number; anywhere: boolean; placed: boolean; picture: boolean; finished?: boolean } | null>(null)
  const activeSource = useRef<string | null>(null)
  const [generation, setGeneration] = useState(0)
  const [audioChange, setAudioChange] = useState(0)
  const restart = useCallback(() => setGeneration(count => count + 1), [])
  const commit = useCallback((seconds: number, duration: number) => latest.current.onProgressCommit(seconds, duration), [])
  const update = useCallback((patch: Partial<PlayerState>) => {
    stateRef.current = { ...stateRef.current, ...patch }
    if (patch.status === 'error') {
      playing.current = false
      stateRef.current.playing = false
    }
    setState(stateRef.current)
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (!source || !video || sourceKey === undefined) return
    const sourceChanged = activeSource.current !== sourceKey
    if (sourceChanged) {
      recoveries.current = { count: 0, at: 0 }
      // The saved preference can arrive before resume data makes the first
      // source available. Keep it for that initial launch; later sources must
      // discard track IDs belonging to the previous stream.
      if (activeSource.current !== null) audio.current = null
      audio.current ??= latest.current.audioTrackId
      activeSource.current = sourceKey
      started.current = false
      playing.current = latest.current.autoPlay
      thorough.current = false
    }
    if (!started.current) { position.current = latest.current.start; started.current = true }
    let cancelled = false, playable = false, live = false
    let launchPosition = position.current, offset = position.current, duration = 0, lastCommit = 0
    const fail = (reason: string) => {
      if (cancelled) return
      // Whatever is still loaded would play on behind the failure. The next Play or seek opens the source again.
      playable = false; engine.current = null; session.current = null
      video.pause()
      // Without a connection every source fails, so say that instead of blaming this one.
      update({ status: 'error', error: navigator.onLine ? reason : OFFLINE, playing: false, buffering: false, reconnecting: false })
    }
    const recover = () => {
      if (cancelled) return true
      const last = recoveries.current
      const count = Date.now() - last.at < 60000 ? last.count + 1 : 1
      if (count > 2) return false
      recoveries.current = { count, at: Date.now() }
      restart()
      return true
    }
    update({ sourceUrl: source, status: 'loading', error: null, hasFrame: false, buffering: false, reconnecting: false, playing: playing.current, currentTime: position.current, ...(sourceChanged ? { duration: 0, hasVideo: false, hasAudio: false, audioTracks: [], selectedAudioTrackId: null, refusedAudioTrackId: undefined, subtitleTracks: [], live: false } : {}) })
    const sync = () => {
      if (!playable) return
      if (session.current?.finished) {
        if (video.paused) return
        session.current.finished = false
      }
      // Until the start position is reached, the clock belongs to the lead-in before it.
      if (!session.current?.placed) {
        if (video.currentTime < launchPosition - offset - .5) return
        if (session.current) session.current.placed = true
      }
      position.current = offset + video.currentTime
      update({ currentTime: position.current, playing: !video.paused, volume: video.volume, muted: video.muted })
      current.tick?.()
      if (Date.now() - lastCommit > 10000) { lastCommit = Date.now(); commit(position.current, duration) }
    }
    const seeking = () => { if (playable) update({ hasFrame: false }) }
    const waiting = () => { if (playable && !video.paused) update({ buffering: true }) }
    const flowing = () => { if (stateRef.current.buffering) update({ buffering: false }) }
    const framed = () => { if (playable && !stateRef.current.hasFrame && !video.seeking && video.readyState >= 2) update({ hasFrame: true }) }
    const broken = () => { if (!cancelled) current.broken() }
    // Browsers play the sound alone when they cannot decode a picture, and report no error.
    const pictured = () => { if (session.current?.picture && !video.videoWidth) broken() }
    const ended = () => {
      position.current = offset + video.currentTime
      if (!live) playing.current = false
      update({ playing: playing.current, currentTime: position.current })
      commit(position.current, duration)
      // Reported lengths are often a little long, so allow what the desktop service allows.
      if (live) { if (!recover()) fail('The channel stopped sending video.') }
      else if (duration <= 0 || position.current >= duration - Math.max(30, duration * .02)) latest.current.onEnded?.()
      else fail('The video stopped before the end.')
    }
    const playbackChanged = () => { if (playable) { playing.current = !video.paused; sync() } }
    const listeners: Array<[string, () => void]> = [
      ['loadeddata', pictured], ['seeking', seeking], ['error', broken], ['waiting', waiting], ['ended', ended],
      ...['loadeddata', 'seeked', 'playing'].map((event): [string, () => void] => [event, framed]),
      ...['playing', 'canplay', 'pause', 'seeked'].map((event): [string, () => void] => [event, flowing]),
      ['play', playbackChanged], ['pause', playbackChanged], ['timeupdate', sync], ['volumechange', sync],
    ]
    for (const [event, listener] of listeners) video.addEventListener(event, listener)
    sentLanguage.current = language.current
    const current = open({
      video, position: position.current, audio: audio.current, audioLanguage: language.current, speed: speed.current, thorough: thorough.current,
      cancelled: () => cancelled,
      playing: () => playing.current,
      currentPosition: () => session.current?.finished ? offset + video.currentTime : position.current,
      opened: media => {
        const placeholder = useDeviceStore.getState().detectPlaceholderClips ? placeholderReason(latest.current.providerStream, media.duration) : null
        if (placeholder) throw new Error(placeholder)
        engine.current = current
        offset = media.offset; launchPosition = media.position ?? launchPosition; duration = media.duration; live = media.live
        session.current = { offset, anywhere: media.anywhere, placed: live, picture: media.hasVideo }
        audio.current = media.selectedAudioTrackId
        update({ duration, hasVideo: media.hasVideo, hasAudio: media.hasAudio, audioTracks: media.audioTracks, selectedAudioTrackId: media.selectedAudioTrackId, subtitleTracks: media.subtitleTracks, live, warning: null })
        video.volume = stateRef.current.volume; video.muted = stateRef.current.muted
        video.defaultPlaybackRate = speed.current; video.playbackRate = speed.current
        return { position: launchPosition }
      },
      ready: () => {
        if (cancelled) return
        playable = true
        update({ status: 'ready' })
        current.tick?.()
        if (playing.current) void video.play().catch((error: unknown) => {
          if (cancelled) return
          playing.current = false
          // A browser that wants a press first may not load a picture until then, so show Play without one.
          update({ playing: false, ...(error instanceof DOMException && error.name === 'NotAllowedError' ? { hasFrame: true } : {}) })
        })
      },
      update: patch => {
        if (cancelled) return
        // Opening the source again has to begin with the sound that really plays.
        if (patch.selectedAudioTrackId) audio.current = patch.selectedAudioTrackId
        update(patch)
      },
      fail, recover,
      tryThorough: () => { if (!cancelled) { thorough.current = true; restart() } },
      reopen: () => { if (!cancelled) restart() },
      rest: () => {
        if (playing.current || stateRef.current.status !== 'ready') return false
        engine.current = null; session.current = null
        return true
      },
    })
    return () => {
      // Removing the source blanks the video element, so copy its picture first.
      latest.current.onTeardown?.()
      cancelled = true
      playable = false
      for (const [event, listener] of listeners) video.removeEventListener(event, listener)
      current.close()
      video.onloadedmetadata = null
      video.pause()
      video.removeAttribute('src')
      video.load()
      if (engine.current === current) { engine.current = null; session.current = null }
      if (duration) commit(position.current, duration)
    }
  }, [source, sourceKey, generation, videoRef, update, open, restart, commit])

  const pause = useCallback(() => {
    playing.current = false
    videoRef.current?.pause()
    update({ playing: false })
    commit(position.current, stateRef.current.duration)
  }, [videoRef, update, commit])
  const play = useCallback(async () => {
    playing.current = true
    if (stateRef.current.duration > 0 && position.current >= stateRef.current.duration) {
      position.current = 0
      update({ currentTime: 0, playing: true })
      restart()
      return
    }
    if (stateRef.current.status === 'loading') update({ playing: true })
    if (engine.current && stateRef.current.status === 'ready' && videoRef.current) {
      const current = engine.current
      // A restart also rejects this. It carries the intent on to the new session.
      try { await videoRef.current.play() } catch { if (engine.current === current) { playing.current = false; update({ playing: false }) } }
    } else if (stateRef.current.status !== 'loading') restart()
  }, [videoRef, update, restart])
  const seek = useCallback(async (seconds: number) => {
    if (stateRef.current.live) return
    const target = Math.max(0, Math.min(seconds, stateRef.current.duration || seconds))
    const video = videoRef.current, current = session.current
    // An outro can end at the exact runtime. Do not start an empty conversion.
    if (stateRef.current.duration > 0 && target >= stateRef.current.duration) {
      playing.current = false
      if (current) current.finished = true
      video?.pause()
      position.current = target
      update({ currentTime: target, playing: false })
      commit(target, stateRef.current.duration)
      latest.current.onEnded?.()
      return
    }
    position.current = target
    update({ currentTime: target })
    commit(target, stateRef.current.duration)
    if (video && current) {
      current.finished = false
      const local = target - current.offset
      let buffered = current.anywhere
      for (let i = 0; i < video.buffered.length; i++) if (local >= video.buffered.start(i) && local < video.buffered.end(i)) buffered = true
      if (buffered) { current.placed = true; video.currentTime = local; return }
      if (engine.current?.seek?.(target)) { current.placed = true; return }
    }
    restart()
  }, [videoRef, update, restart, commit])
  const setAudioTrack = useCallback((id: string | null) => {
    if (id === audio.current) return
    audio.current = id
    // Shown at once. The engine corrects it if the sound turns out not to play.
    if (stateRef.current.audioTracks.some(track => track.id === id)) update({ selectedAudioTrackId: id })
    if (engine.current?.setAudio) setAudioChange(count => count + 1)
    else restart()
  }, [restart, update])
  // Waits for a render, because the choice of a track also changes the preferred language.
  useEffect(() => {
    if (audioChange && !engine.current?.setAudio?.(audio.current, language.current)) restart()
  }, [audioChange, restart])
  // The saved language can arrive after the first source was asked for.
  useEffect(() => {
    if (state.status !== 'ready' || !audioLanguage || audioLanguage === sentLanguage.current) return
    sentLanguage.current = audioLanguage
    const spoken = (track?: { language: string }) => normalizeLanguage(track?.language ?? '') === normalizeLanguage(audioLanguage)
    const { audioTracks } = stateRef.current
    if (spoken(audioTracks.find(track => track.id === audio.current))) return
    // The engine picks between several in one language, leaving commentary for last.
    if (audioTracks.some(spoken)) setAudioTrack(null)
  }, [state.status, audioLanguage, setAudioTrack])
  // MediaSource reload resets playbackRate to defaultPlaybackRate. Keep both
  // synchronized so audio switches and unbuffered seeks retain the chosen rate.
  const setPlaybackSpeed = useCallback((value: number) => {
    if (value === speed.current) return
    speed.current = value
    if (videoRef.current) { videoRef.current.defaultPlaybackRate = value; videoRef.current.playbackRate = value }
    update({ playbackSpeed: value })
  }, [videoRef, update])
  const setVolume = useCallback((value: number) => {
    const volume = Math.min(1, Math.max(0, value))
    if (videoRef.current) { videoRef.current.volume = volume; videoRef.current.muted = volume === 0 }
    update({ volume, muted: volume === 0 })
  }, [videoRef, update])
  const toggleMute = useCallback(() => {
    const muted = !stateRef.current.muted
    if (videoRef.current) videoRef.current.muted = muted
    update({ muted })
  }, [videoRef, update])
  const toggle = useCallback(() => { if (stateRef.current.playing) pause(); else void play() }, [pause, play])
  const retry = useCallback(() => {
    thorough.current = false
    recoveries.current = { count: 0, at: 0 }
    playing.current = true
    restart()
  }, [restart])
  useEffect(() => {
    if (state.error !== OFFLINE) return
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [state.error, retry])
  return { state, play, pause, seek, setVolume, setAudioTrack, setPlaybackSpeed, toggleMute, toggle, retry }
}
