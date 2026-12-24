import { useEffect, useState } from 'react'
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
export function useAudioTrack({ source, language, choice, id, found, setFound }: ReturnType<typeof useAudioChoice>, state: PlayerState, stream: PlayableStream, setAudioTrack: (id: string | null) => unknown) {
  const tracks = !state.sourceUrl || state.sourceUrl === stream.url ? state.audioTracks : none
  const wanted = chooseAudio(tracks, state.selectedAudioTrackId, { id: choice.preferredAudioTrackId, source: choice.preferredAudioSource, language, kind: choice.preferredAudioKind }, source)
  if (tracks.length && (found?.source !== source || found.id !== wanted)) setFound({ source, id: wanted })
  useEffect(() => { if (id) void setAudioTrack(id) }, [setAudioTrack, id, source])
  // Changing takes a moment, and the panel already shows what was asked for.
  const selected = tracks.find(track => track.id === (id ?? state.selectedAudioTrackId)) ?? tracks.find(track => track.id === state.selectedAudioTrackId) ?? null
  return {
    tracks, selected,
    /** What to remember when someone picks a track. */
    choose(track: PlayerState['audioTracks'][number]): Choice {
      return { preferredAudioLanguage: track.language || null, preferredAudioKind: audioKind(track), preferredAudioTrackId: track.id, preferredAudioSource: source }
    },
  }
}
const none: PlayerState['audioTracks'] = []
