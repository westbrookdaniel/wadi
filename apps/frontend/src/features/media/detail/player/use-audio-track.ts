import { useEffect, useRef, useState } from 'react'
import { toast } from '@/components/ui/toast-context'
import type { PlayableStream } from '../types'
import type { LocalPlaybackState, PlayerState } from './state'
import { audioKind, chooseAudio, sourceKey } from './tracks'

type Choice = Pick<LocalPlaybackState, 'preferredAudioLanguage' | 'preferredAudioKind' | 'preferredAudioTrackId' | 'preferredAudioSource'>

/** What a video plays with before its tracks are known, and what to tell the player when they are. */
export function useAudioChoice(stream: PlayableStream, choice: Choice, usualLanguage: string | null) {
  const source = sourceKey(stream), language = choice.preferredAudioLanguage ?? usualLanguage
  // Set once the file has said what it has. Null leaves it to the player.
  const [found, setFound] = useState<{ source: string; id: string | null }>()
  const id = found?.source === source ? found.id : choice.preferredAudioSource === source ? choice.preferredAudioTrackId : null
  return { source, language, choice, id, found, setFound }
}

/** Keeps the player on the track someone wants, once the file says what it has. */
export function useAudioTrack({ source, language, choice, id, found, setFound }: ReturnType<typeof useAudioChoice>, state: PlayerState, stream: PlayableStream, setAudioTrack: (id: string | null) => unknown, onChange: (choice: Choice) => void) {
  const tracks = !state.sourceUrl || state.sourceUrl === stream.url ? state.audioTracks : none
  const wanted = chooseAudio(tracks, state.selectedAudioTrackId, { id: choice.preferredAudioTrackId, source: choice.preferredAudioSource, language, kind: choice.preferredAudioKind }, source)
  if (tracks.length && (found?.source !== source || found.id !== wanted)) setFound({ source, id: wanted })
  useEffect(() => { if (id) void setAudioTrack(id) }, [setAudioTrack, id, source])
  // What is heard, which isn't always what was asked for: a browser can't play every sound.
  const selected = tracks.find(track => track.id === state.selectedAudioTrackId) ?? null
  // Sound that can't be played here isn't worth remembering, and would stop the film from opening the next time.
  const asked = useRef<{ id: string; before: Choice } | null>(null), refused = state.refusedAudioTrackId
  useEffect(() => {
    if (!refused || asked.current?.id !== refused) return
    toast({ title: "This browser can't play that audio track" })
    onChange(asked.current.before)
    asked.current = null
  }, [refused, onChange])
  return {
    tracks, selected,
    onSelect(track: PlayerState['audioTracks'][number]) {
      const { preferredAudioLanguage, preferredAudioKind, preferredAudioTrackId, preferredAudioSource } = choice
      // One that was still being tried is no choice to go back to.
      const before = asked.current && refused === null ? asked.current.before : { preferredAudioLanguage, preferredAudioKind, preferredAudioTrackId, preferredAudioSource }
      asked.current = { id: track.id, before }
      onChange({ preferredAudioLanguage: track.language || null, preferredAudioKind: audioKind(track), preferredAudioTrackId: track.id, preferredAudioSource: source })
      setAudioTrack(track.id)
    },
  }
}
const none: PlayerState['audioTracks'] = []
