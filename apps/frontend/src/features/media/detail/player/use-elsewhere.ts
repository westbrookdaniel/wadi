import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from '@/components/ui/toast-context'
import { elsewhere, hasLanguage, isNamed, triedKey, type Elsewhere, type TrackType } from './elsewhere'
import type { LocalPlaybackState, PlayerState } from './state'
import { languageName, normalizeLanguage } from './subtitle-utils'
import type { useAudioTrack } from './use-audio-track'
import type { usePlayerSources } from './use-player-sources'
import type { useSubtitles } from './use-subtitles'

/** Tracks inside a file can turn up a little after it starts. */
const settles = 3000
const none: never[] = []

type Asked = { type: TrackType; language: string; video: string; /** The source it was missing from. */ from: string | undefined; undo: () => void }

/** Changing to a source with a language this one lacks, and going back to the old choice when it isn't there after all. */
export function useElsewhere({ open, sources, state, audio, subtitles, preferences, usualLanguage, onChange }: {
  open: boolean
  sources: Pick<ReturnType<typeof usePlayerSources>, 'list' | 'ranked' | 'described' | 'failures' | 'choose' | 'episodeKey'>
  state: PlayerState
  audio: ReturnType<typeof useAudioTrack>
  subtitles: ReturnType<typeof useSubtitles>
  preferences: LocalPlaybackState
  /** The language someone usually wants to hear. */
  usualLanguage: string | null
  onChange: (patch: Partial<LocalPlaybackState>) => void
}) {
  const { ranked, described: playing, failures, episodeKey: video } = sources
  const [tried, setTried] = useState<string[]>(none)
  const [asked, setAsked] = useState<Asked | null>(null)
  const heard = audio.selected?.language ?? null
  const { preferredAudioLanguage, preferredAudioKind, preferredAudioTrackId, preferredAudioSource, preferredSubtitleLanguage, subtitlesEnabled } = preferences
  const spoken = useMemo(() => audio.tracks.map(track => track.language), [audio.tracks])
  // Signs or a commentary are no use to someone who wants to read what is said.
  const written = useMemo(() => subtitles.tracks.filter(track => track.kind === 'full' || track.kind === 'hearing').map(track => track.language), [subtitles.tracks])

  // Once every addon has answered, so that no row moves away from under a finger.
  const listed = open && !sources.list.isSearching
  const rows = useMemo(() => {
    const find = (type: TrackType, has: string[], first: Array<string | null>) => elsewhere(type, ranked, {
      playing, has, heard, tried, failed: failures.map(failure => failure.url),
      wanted: [...first, navigator.language, 'en'].filter(language => language !== null),
    })
    return { audio: listed ? find('audio', spoken, [preferredAudioLanguage, usualLanguage]) : none, subtitles: listed && !subtitles.loading ? find('subtitles', written, [preferredSubtitleLanguage]) : none }
  }, [listed, subtitles.loading, ranked, playing, failures, heard, tried, spoken, written, preferredAudioLanguage, usualLanguage, preferredSubtitleLanguage])

  // Something else picked since then stands.
  const stands = asked && asked.video === video && (asked.type === 'audio' ? normalizeLanguage(preferredAudioLanguage ?? '') === asked.language && !preferredAudioTrackId : subtitles.wanting === asked.language)
  if (asked && !stands) setAsked(null)
  // Sound without a name may well be the right one.
  const here = Boolean(asked && (hasLanguage(asked.type === 'audio' ? spoken : written, asked.language) || asked.type === 'audio' && !spoken.some(isNamed)))
  // Another source may have taken over by now, even the one this started from.
  const ready = state.status === 'ready' && Boolean(state.sourceUrl) && state.sourceUrl === playing.url && !(asked?.type === 'subtitles' && subtitles.loading)

  const onPick = (type: TrackType, { language, stream }: Pick<Elsewhere, 'language' | 'stream'>) => {
    // What was asked for just before and hasn't turned up is no choice to go back to.
    const unmet = asked && stands && !(ready && here) ? asked : null
    if (unmet && unmet.type !== type) unmet.undo()
    const ask = (language: string, undo: () => void) => setAsked({ type, language, video, from: playing.url, undo: unmet?.type === type ? unmet.undo : undo })
    if (type === 'subtitles') {
      const wanted = normalizeLanguage(language ?? preferredSubtitleLanguage ?? navigator.language)
      const back = subtitles.want({ id: '', language: wanted, kind: 'full' })
      onChange({ subtitlesEnabled: true, preferredSubtitleLanguage: wanted })
      ask(wanted, () => { back(); onChange({ subtitlesEnabled, preferredSubtitleLanguage }) })
    } else if (language) {
      onChange({ preferredAudioLanguage: language, preferredAudioKind: 'main', preferredAudioTrackId: null, preferredAudioSource: null })
      ask(language, () => onChange({ preferredAudioLanguage, preferredAudioKind, preferredAudioTrackId, preferredAudioSource }))
    }
    // Several is all it said, so there is no language it can be missing.
    if (!language) setTried(before => [...before, triedKey(type, null, stream.url)])
    sources.choose(stream)
  }

  const pictures = asked?.type === 'subtitles' && subtitles.pictures.includes(languageName(asked.language))
  useEffect(() => {
    if (!asked || !ready) return
    const timer = setTimeout(() => {
      setAsked(null)
      if (here) return
      asked.undo()
      // Back where it began, because the other one didn't play. That has been said.
      if (playing.url === asked.from) return
      setTried(before => [...before, triedKey(asked.type, asked.language, playing.url)])
      const name = languageName(asked.language)
      toast({ title: pictures ? `The ${name} subtitles in that source are pictures, which can't be shown here` : `No ${name}${asked.type === 'subtitles' ? ' subtitles' : ''} found in that source` })
    }, settles)
    return () => clearTimeout(timer)
  }, [asked, ready, here, pictures, playing.url])

  // Leaving before it turned up keeps the old choice for the next time.
  const leaving = useRef<(() => void) | null>(null)
  useEffect(() => { leaving.current = asked && stands && !(ready && here) ? asked.undo : null })
  useEffect(() => () => { leaving.current?.(); leaving.current = null }, [])

  return { ...rows, onPick }
}
