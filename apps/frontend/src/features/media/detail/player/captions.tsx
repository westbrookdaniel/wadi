import type { CSSProperties } from 'react'
import { captionBackgroundStyle, captionStyle } from './caption-style'
import type { LocalPlaybackState } from './state'

/** The words over the video. index.css keeps them clear of the controls and the panels. */
export function PlayerCaptions({ text, value }: { text: string; value: LocalPlaybackState }) {
  if (!text) return null
  return <div className="player-captions pointer-events-none absolute z-[4] text-center" style={{
    '--caption-offset': `${value.subtitlePosition * 100 + value.subtitleOffsetY}px`,
    transform: `translateX(${value.subtitleOffsetX}px)`,
  } as CSSProperties}>
    <div className="caption-words" style={captionStyle(value)}><span style={captionBackgroundStyle(value)}>{text}</span></div>
  </div>
}
