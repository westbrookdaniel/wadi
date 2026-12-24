import type { SubtitleCue } from './subtitle-utils'

/** Hands over the lines of a track the player reads itself, and all of them again whenever there are more. The answer stops it. */
export type WatchLines = (show: (cues: SubtitleCue[]) => void) => () => void

export type PlayerStatus = 'idle' | 'loading' | 'ready' | 'error'

// A desktop seek rebuilds the buffer but keeps the timeline and controls usable.
export function canControlPlayback({ status, duration }: Pick<PlayerState, 'status' | 'duration'>) {
  return status === 'ready' || (status === 'loading' && duration > 0)
}

export type PlayerState = {
  sourceUrl?: string
  status: PlayerStatus
  warning: string | null
  error: string | null
  duration: number
  currentTime: number
  playing: boolean
  volume: number
  muted: boolean
  /** The picture (or sound) for the current position is ready to show. */
  hasFrame: boolean
  hasVideo: boolean
  hasAudio: boolean
  playbackSpeed: number
  audioTracks: Array<{
    id: string
    label: string
    language: string
    /** How many channels, and what the track is for, where the player can tell. */
    channels?: number
    kind?: 'commentary' | 'description'
  }>
  selectedAudioTrackId: string | null
  /** Someone asked for this one and it can't be played here, so the one before plays on. Null while a new one is being tried. */
  refusedAudioTrackId?: string | null
  /** Playback has run out of loaded video and is waiting for more. */
  buffering?: boolean
  /** The player is trying to get a dropped connection back. */
  reconnecting?: boolean
  /** A channel or other stream with no end. */
  live?: boolean
  /** Subtitles inside the video file. Picture ones have no text and no link. */
  subtitleTracks?: Array<{ id: string; label: string; language: string; forced: boolean; hearing?: boolean; text: boolean; url: string | null; watch?: WatchLines }>
}

export type LocalPlaybackState = {
  subtitlesEnabled: boolean
  preferredSubtitleLanguage: string | null
  subtitleDelay: number
  /** Seconds each subtitle file was moved by, for the video file it was moved for. */
  subtitleSync: Record<string, number>
  subtitleSize: number
  subtitlePosition: number
  subtitleTextColor: string
  subtitleBackgroundColor: string
  subtitleBackgroundOpacity: number
  subtitleOutlineColor: string
  subtitleOutlineWidth: number
  subtitleOutlineStyle: string
  subtitleFontFamily: string
  subtitleOffsetX: number
  subtitleOffsetY: number
  playbackSpeed: number
  preferredAudioLanguage: string | null
  preferredAudioKind: 'main' | 'commentary' | 'description'
  /** Only for the source below, since another file numbers its tracks its own way. */
  preferredAudioTrackId: string | null
  preferredAudioSource: string | null
}

export const initialPlayerState: PlayerState = {
  status: 'idle',
  warning: null,
  error: null,
  duration: 0,
  currentTime: 0,
  playing: false,
  volume: 0.7,
  muted: false,
  hasFrame: false,
  hasVideo: false,
  hasAudio: false,
  playbackSpeed: 1,
  audioTracks: [],
  selectedAudioTrackId: null,
}

export const initialLocalPlaybackState: LocalPlaybackState = {
  subtitlesEnabled: true,
  preferredSubtitleLanguage: null,
  subtitleDelay: 0,
  subtitleSync: {},
  subtitleSize: 1.15,
  subtitlePosition: 0,
  subtitleTextColor: '#FFFFFF',
  subtitleBackgroundColor: '#000000',
  subtitleBackgroundOpacity: 0,
  subtitleOutlineColor: '#000000',
  subtitleOutlineWidth: 1.5,
  subtitleOutlineStyle: 'outline',
  subtitleFontFamily: 'sans-serif',
  subtitleOffsetX: 0,
  subtitleOffsetY: 0,
  playbackSpeed: 1,
  preferredAudioLanguage: null,
  preferredAudioKind: 'main',
  preferredAudioTrackId: null,
  preferredAudioSource: null,
}
