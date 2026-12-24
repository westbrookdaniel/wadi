import { createContext, type ReactNode } from 'react'
import type { Buttons } from '@/features/controller/buttons'
import type { PlayableStream } from '../types'
import type { PlayerState } from './state'

export type ChannelPlayer = { state: PlayerState; seek: (seconds: number) => void; controlsVisible: boolean; failed: boolean; /** Every source that didn't play, oldest first. */ failures: Array<{ stream: PlayableStream; reason: string }>; /** The source in use, or the last one tried. */ stream: PlayableStream; openSources: () => void }

/** Present while a channel drives the player: it says where to begin, what follows, and draws over the video. */
export type ChannelPlayback = {
  startAt: number
  /** Such as "3 Harbour nights, S2 E4". */
  line?: string
  onEnded: () => void
  /** What a controller does here instead. */
  buttons?: Buttons
  render: (player: ChannelPlayer) => ReactNode
}

export const ChannelPlaybackContext = createContext<ChannelPlayback | null>(null)
