import { useEffect, useMemo, useState } from 'react'
import { toast } from '@/components/ui/toast-context'
import type { PlayableStream } from '../types'
import { elsewhere, hasLanguage, triedKey, type Elsewhere, type TrackType } from './elsewhere'
import type { LocalPlaybackState, PlayerState } from './state'
import { languageName } from './subtitle-utils'
import type { useAudioTrack } from './use-audio-track'
import type { usePlayerSources } from './use-player-sources'
import type { useSubtitles } from './use-subtitles'

/** Tracks inside a file can turn up a little after it starts. */
const settles = 3000
const noTracks: string[] = []

type Asked = { type: TrackType; language: string; video: string; /** The source it was missing from. */ from: string | undefined; undo: () => void }

/** Changing to a source with a language this one lacks, and going back to the old choice when it isn't there after all. */
export function useElsewhere({ open, sources, state, audio, subtitles, preferences, usualLanguage, onChange }: {
  open: boolean
  sources: Pick<ReturnType<typeof usePlayerSources>, 'ranked' | 'described' | 'failures' | 'choose' | 'episodeKey'>
  state: PlayerState
  audio: ReturnType<typeof useAudioTrack>
  subtitles: ReturnType<typeof useSubtitles>
  preferences: LocalPlaybackState
  /** The language someone usually wants to hear. */
  usualLanguage: string | null
  onChange: (patch: Partial<LocalPlaybackState>) => void
}) {
  const { ranked, described: playing, failures, episodeKey: video } = sources
  const [tried, setTried] = useState<string[]>(noTracks)
  const [asked, setAsked] = useState<Asked | null>(null)
  const heard = audio.selected?.language ?? null
  const { preferredAudioLanguage, preferredAudioKind, preferredAudioTrackId, preferredAudioSource, preferredSubtitleLanguage, subtitlesEnabled } = preferences
  const spoken = useMemo(() => audio.tracks.map(track => track.language), [audio.tracks])
  const written = useMemo(() => subtitles.tracks.map(track => track.language), [subtitles.tracks])

  const rows = useMemo(() => {
    const find = (type: TrackType, has: string[], first: Array<string | null>) => open ? elsewhere(type, ranked, {
      playing, has, heard, tried, failed: failures.map(failure => failure.url),
      wanted: [...first, navigator.language, 'en'].filter(language => language !== null),
    }) : []
    return { audio: find('audio', spoken, [preferredAudioLanguage, usualLanguage]), subtitles: find('subtitles', written, [preferredSubtitleLanguage]) }
  }, [open, ranked, playing, failures, heard, tried, spoken, written, preferredAudioLanguage, usualLanguage, preferredSubtitleLanguage])

  const pick = (type: TrackType, { language, stream }: { language: string | null; stream: PlayableStream }) => {
    if (type === 'audio') {
      if (language) {
        onChange({ preferredAudioLanguage: language, preferredAudioKind: 'main', preferredAudioTrackId: null, preferredAudioSource: null })
        setAsked({ type, language, video, from: playing.url, undo: () => onChange({ preferredAudioLanguage, preferredAudioKind, preferredAudioTrackId, preferredAudioSource }) })
      }
    } else {
      const wanted = language ?? preferredSubtitleLanguage ?? navigator.language
      const back = subtitles.want({ id: '', language: wanted, kind: 'full' })
      onChange({ subtitlesEnabled: true, preferredSubtitleLanguage: wanted })
      setAsked({ type, language: wanted, video, from: playing.url, undo: () => { back(); onChange({ subtitlesEnabled, preferredSubtitleLanguage }) } })
    }
    // Several is all it said, so there is no language it can be missing.
    if (!language) setTried(before => [...before, triedKey(type, null, stream.url)])
    sources.choose(stream)
  }

  // Something else picked since then stands.
  const stands = asked && asked.video === video && (asked.type === 'audio' ? preferredAudioLanguage === asked.language && !preferredAudioTrackId : subtitles.wanting === asked.language)
  if (asked && !stands) setAsked(null)
  // Sound without a name may well be the right one.
  const here = Boolean(asked && (hasLanguage(asked.type === 'audio' ? spoken : written, asked.language) || asked.type === 'audio' && spoken.every(language => languageName(language) === 'Unknown language')))
  const now = state.sourceUrl
  const ready = state.status === 'ready' && Boolean(now) && now !== asked?.from && !(asked?.type === 'subtitles' && subtitles.loading)
  useEffect(() => {
    if (!asked || !ready) return
    const timer = setTimeout(() => {
      setAsked(null)
      if (here) return
      setTried(before => [...before, triedKey(asked.type, asked.language, now ?? undefined)])
      asked.undo()
      toast({ title: `No ${languageName(asked.language)}${asked.type === 'subtitles' ? ' subtitles' : ''} found in that source` })
    }, settles)
    return () => clearTimeout(timer)
  }, [asked, ready, here, now])

  return { audio: rows.audio, subtitles: rows.subtitles, onPick: (type: TrackType, row: Elsewhere) => pick(type, row) }
}
