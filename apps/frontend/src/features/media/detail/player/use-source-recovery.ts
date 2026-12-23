import { useCallback, useEffect, useRef, useState } from 'react'
import type { PlayableStream } from '../types'
import type { PlayerState } from './state'
import { localFailure } from '../provider-status'

export function useSourceRecovery({ episodeKey, source, state, candidates, enabled, attempts, timeoutSeconds, savedPosition, onSwitch, onFailure }: {
  episodeKey: string
  source: PlayableStream
  state: PlayerState
  candidates: PlayableStream[]
  enabled: boolean
  attempts: number
  timeoutSeconds: number
  savedPosition: number
  onSwitch: (stream: PlayableStream, position: number, playing: boolean) => void
  onFailure: (stream: PlayableStream) => void
}) {
  const session = useRef({ episodeKey, tried: new Set<string>(), count: 0, failures: new Set<string>(), position: savedPosition, playing: true, next: '' })
  const sourcePhase = useRef({ url: source.url, awaitingLoad: false })
  const [notice, setNotice] = useState<string | null>(null)
  const [failures, setFailures] = useState<Array<{ url: string | undefined; stream: PlayableStream; source: string; reason: string }>>([])
  // The automatic switch in progress, or the failure waiting for one.
  const [switching, setSwitching] = useState<{ from: PlayableStream; reason: string; to?: PlayableStream } | null>(null)
  const retrying = state.status === 'loading' && !switching?.to
  if (switching && (retrying || state.hasFrame && state.status === 'ready' && state.sourceUrl === source.url)) setSwitching(null)
  const recordFailure = useCallback((stream: PlayableStream, detail: string) => {
    // Provider links can carry private tokens, and some addons leave spaces in them.
    const text = stream.url ? detail.replaceAll(stream.url, 'https://link') : detail
    const reason = text.replace(/https?:\/\/\S+?(?=:?(?:\s|$))/gi, 'the video link')
    setSwitching({ from: stream, reason })
    const source = [stream.name, stream.title].filter(Boolean).join(' · ') || 'Source'
    const failure = { url: stream.url, stream, source, reason }
    // A source tried again keeps its place, with what went wrong last.
    setFailures(previous => previous.some(item => item.url === stream.url) ? previous.map(item => item.url === stream.url ? failure : item) : [...previous, failure])
  }, [])
  const [exhausted, setExhausted] = useState(false)
  const snapshot = useRef({ source, state, candidates, enabled, attempts, onSwitch, onFailure, savedPosition })
  useEffect(() => { snapshot.current = { source, state, candidates, enabled, attempts, onSwitch, onFailure, savedPosition } })
  useEffect(() => {
    if (session.current.episodeKey !== episodeKey) {
      session.current = { episodeKey, tried: new Set(), count: 0, failures: new Set(), position: savedPosition, playing: true, next: '' }
      setSwitching(null)
      setFailures([])
      setNotice(null)
      setExhausted(false)
    }
    if (sourcePhase.current.url !== source.url) {
      sourcePhase.current = { url: source.url, awaitingLoad: true }
      // A source picked by hand starts clean instead of under the last failure.
      if (session.current.next !== source.url) {
        setSwitching(null)
        setNotice(null)
        setExhausted(false)
      }
      session.current.next = ''
    }
    if (state.status === 'loading' || state.sourceUrl === source.url) sourcePhase.current.awaitingLoad = false
    if (state.status === 'idle' && session.current.count === 0) session.current.position = savedPosition
    if (!sourcePhase.current.awaitingLoad && (!state.sourceUrl || state.sourceUrl === source.url) && state.status === 'ready' && state.duration > 0) {
      session.current.position = state.currentTime
      session.current.playing = state.playing
      setNotice(null)
      setExhausted(false)
    }
  }, [episodeKey, savedPosition, state.status, state.duration, state.currentTime, state.playing, state.hasFrame, state.sourceUrl, source.url])

  const tryAnother = useCallback((automatic = false) => {
    const current = snapshot.current
    const tracking = session.current
    const url = current.source.url ?? ''
    tracking.tried.add(url)
    if (automatic) {
      if (!current.enabled || tracking.count >= current.attempts || tracking.failures.has(url)) return false
      tracking.failures.add(url)
      current.onFailure(current.source)
    }
    const next = current.candidates.find(candidate => candidate.url && !tracking.tried.has(candidate.url))
    if (!next || automatic && tracking.count >= current.attempts) {
      setExhausted(true)
      setNotice('No more matching sources to try. Choose another source or adjust your preferences.')
      return false
    }
    tracking.tried.add(next.url!)
    tracking.next = next.url!
    setSwitching(previous => automatic && previous ? { ...previous, to: next } : null)
    if (automatic) tracking.count += 1
    setExhausted(false)
    setNotice(automatic ? `Trying another source… (${tracking.count}/${current.attempts})` : 'Switching source…')
    current.onSwitch(next, tracking.position, tracking.playing)
    return true
  }, [])

  /** Forgets every failure. True when that moved back to the first source, false when it is already current. */
  const startOver = useCallback(() => {
    const tracking = session.current, first = failures[0]?.stream
    Object.assign(tracking, { tried: new Set(), count: 0, failures: new Set(), playing: true })
    setFailures([])
    setSwitching(null)
    setNotice(null)
    setExhausted(false)
    if (!first?.url || first.url === snapshot.current.source.url) return false
    tracking.next = first.url
    snapshot.current.onSwitch(first, tracking.position, true)
    return true
  }, [failures])

  const recover = useCallback(() => {
    const tracking = session.current
    if (tracking.count >= snapshot.current.attempts) {
      setExhausted(true)
      setNotice('Automatic retry limit reached. Choose another source to continue.')
    } else if (!tryAnother(true)) {
      // Also covers a source that already failed this episode and was picked again.
      setExhausted(true)
      setNotice(current => current ?? 'Choose another source to continue.')
    }
  }, [tryAnother])

  useEffect(() => {
    // Another source would hit the same problem on this computer.
    const failed = state.status === 'error' && !localFailure(state.error ?? '') && (!state.sourceUrl || state.sourceUrl === source.url) && !sourcePhase.current.awaitingLoad
    if (failed) recordFailure(source, state.error ?? 'The provider could not play this source.')
    if (failed && enabled) recover()
  }, [enabled, attempts, state.status, state.sourceUrl, source, state.error, recordFailure, recover])
  useEffect(() => {
    if (!enabled || state.status !== 'loading' || state.duration > 0) return
    const timer = setTimeout(() => {
      recordFailure(snapshot.current.source, `The provider took too long to respond (${timeoutSeconds} seconds).`)
      recover()
    }, timeoutSeconds * 1000)
    return () => clearTimeout(timer)
  }, [enabled, state.status, state.duration, source.url, timeoutSeconds, recordFailure, recover])
  return {
    failures, notice, exhausted, switching, startOver, tryAnother: () => tryAnother(false),
    getPosition: () => session.current.position,
    getPlaying: () => session.current.playing,
  }
}
