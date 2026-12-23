import { createContext, type ReactNode } from 'react'
import type { PlayerState } from './state'

export type ChannelPlayer = { state: PlayerState; seek: (seconds: number) => void; controlsVisible: boolean; failed: boolean; casting: boolean }

/** Present while a channel drives the player: it says where to begin, what follows, and draws over the video. */
export type ChannelPlayback = {
  startAt: number
  /** Such as "3 Harbour nights, S2 E4". */
  line?: string
  onEnded: () => void
  render: (player: ChannelPlayer) => ReactNode
}

export const ChannelPlaybackContext = createContext<ChannelPlayback | null>(null)
