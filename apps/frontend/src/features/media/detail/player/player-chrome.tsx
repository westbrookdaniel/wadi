import { ArrowLeft, Captions, Layers, Maximize, Pause, PictureInPicture2, Play, Volume1, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useState } from 'react'
import { buttons } from '@/features/controller/buttons'
import { Button } from '@/components/ui/button'
import { useIsPhone } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'
import type { PlaybackTarget } from '../types'
import { ControlButton } from './control-button'
import { CopyStreamLink } from './copy-stream-link'
import { episodeBadge } from './episode-badge'
import { formatTimestamp } from './format-timestamp'
import { ProgressScrubber } from './progress-scrubber'
import { skipLabels, type SkipSegment } from './skip-segments'
import { SpeedMenu } from './speed-menu'
import { canControlPlayback, type PlayerState } from './state'
import { toggleFullscreen } from './toggle-fullscreen'
import { useSkipPrompt } from './use-skip-prompt'

const opensPanel = 'h-8 aria-expanded:text-primary'

/** Everything over the video that goes away by itself. */
export function PlayerChrome({
  streamLink, skipSegment, mediaName, state, channelLine, episodeContext, hasEpisodeSwapper, forceVisible, onOpenEpisodeSwapper,
  playbackSpeed, onPlaybackSpeedChange, onPictureInPicture, onBack, onTogglePlay, onSeek, onDragging, onVolumeChange, onToggleMute,
  onOpenTracks, tracksOpen, subtitleLabel, onOpenSources, sourceLabel, sourcesOpen,
}: {
  onOpenSources?: () => void
  /** The resolution that is playing, when it is known. */
  sourceLabel?: string | null
  sourcesOpen?: boolean
  skipSegment?: SkipSegment
  mediaName: string
  state: PlayerState
  /** A channel's own second line, on a phone. */
  channelLine?: string
  episodeContext: PlaybackTarget['episodeContext']
  hasEpisodeSwapper: boolean
  forceVisible: boolean
  onOpenEpisodeSwapper: () => void
  streamLink?: string | null
  playbackSpeed: number
  onPlaybackSpeedChange: (value: number) => void
  /** Present where the browser can float the video over other windows. */
  onPictureInPicture?: () => void
  onBack: () => void
  onTogglePlay: () => void
  onSeek: (seconds: number) => void
  /** Whether the timeline is held. */
  onDragging: (dragging: boolean) => void
  onVolumeChange: (volume: number) => void
  onToggleMute: () => void
  onOpenTracks: () => void
  tracksOpen?: boolean
  /** The subtitles that are on, such as "English" or "Off". */
  subtitleLabel: string
}) {
  const phone = useIsPhone()
  const skipPrompt = useSkipPrompt(skipSegment)
  const disabled = !canControlPlayback(state)
  const volume = state.muted ? 0 : state.volume
  const VolumeIcon = volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false)
  const [dragged, setDragged] = useState<number | null>(null)
  const currentTime = dragged ?? state.currentTime, dragging = dragged !== null
  useEffect(() => {
    if (!dragging) return
    onDragging(true)
    return () => onDragging(false)
  }, [dragging, onDragging])
  const visible = dragging || state.status === 'loading' || state.status === 'idle' || forceVisible || speedMenuOpen
  const line = phone && channelLine ? channelLine : episodeContext ? [episodeBadge(episodeContext), episodeContext.title].filter(Boolean).join(' · ') : null

  return (
    <>
      {skipPrompt.visible && skipSegment ? <div ref={buttons(() => ({ b: { label: 'Close', run: skipPrompt.dismiss } }))} role="group" aria-label="Skip segment" className="absolute bottom-[calc(10rem+var(--hint-bar))] right-4 z-[6] flex gap-2 sm:right-6">
        <Button data-lands="" className="bg-white text-black hover:bg-white/90" onClick={() => { skipPrompt.dismiss(); onSeek(skipSegment.end) }}>{skipLabels[skipSegment.type]}</Button>
        <Button variant="secondary" className="bg-black/70 text-white hover:bg-black/90" onClick={skipPrompt.dismiss}>Dismiss</Button>
      </div> : null}
      <div
        data-visible={visible}
        className={cn(
          'player-chrome pointer-events-none absolute inset-x-0 top-0 bottom-0 z-[5] flex translate-y-1 flex-col justify-between opacity-0 transition-[opacity,transform] duration-200',
          visible ? 'translate-y-0 opacity-100' : '[&_*]:!pointer-events-none',
        )}
      >
        <div className="player-top-controls pointer-events-auto flex items-start justify-between gap-3 p-4 sm:p-6">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Button
              variant="ghost"
              size="icon-lg"
              className="size-11 rounded-full border-0 bg-black/55 text-white hover:bg-white/15 hover:text-white dark:hover:bg-white/15 focus-visible:bg-white/15 focus-visible:text-white focus-visible:ring-white/30 [&_svg]:size-[22px]"
              type="button"
              onClick={onBack}
              aria-label="Back"
            >
              <ArrowLeft aria-hidden="true" />
            </Button>
            <button type="button" className="player-episode flex min-w-0 items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-white/10" onClick={hasEpisodeSwapper ? onOpenEpisodeSwapper : undefined} disabled={!hasEpisodeSwapper} aria-label={hasEpisodeSwapper ? 'Choose episode' : undefined}>
              <div className="grid min-w-0 gap-0.5"><span className="truncate text-sm font-medium max-sm:text-base">{mediaName}</span>{line ? <span className="truncate text-xs text-white/65">{line}</span> : null}</div>
            </button>
          </div>

          {state.warning ? <div className="player-problem flex items-center justify-between gap-3 rounded-xl bg-[#1c1e22]/90 px-3 text-[13px] leading-snug text-white/90">
            <p role="status" className="min-w-0 py-2.5">{state.warning}</p>
          </div> : null}
        </div>

        <div ref={reportHeight} className="player-bottom-controls pointer-events-auto grid gap-1 px-4 pb-4 sm:px-6 sm:pb-6">
          <ProgressScrubber label={`Seek ${mediaName}`} value={currentTime} max={state.duration} disabled={disabled || state.duration <= 0} onChange={onSeek} onDrag={setDragged} />

          <div className="player-toolbar @container grid gap-1 px-1 py-1 max-[340px]:px-0 [@media(max-height:500px)]:px-0">
            <div className="flex min-h-11 items-center gap-2 @max-[760px]:grid @max-[760px]:grid-cols-[auto_1fr_auto]">
              <ControlButton label={state.playing ? 'Pause' : 'Play'} size="icon" onClick={onTogglePlay} disabled={disabled}>
                {state.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
              </ControlButton>

              <span className="min-w-[104px] whitespace-nowrap text-sm font-medium tabular-nums text-white/86 @max-[760px]:min-w-0">
                {state.live ? 'Live' : `${formatTimestamp(currentTime)}${state.duration > 0 ? ` / ${formatTimestamp(state.duration)}` : ''}`}
              </span>

              <div className="flex items-center gap-2 @max-[760px]:col-start-3 @max-[760px]:row-start-1">
                <ControlButton label={state.muted ? 'Unmute' : 'Mute'} onClick={onToggleMute} disabled={disabled || !state.hasAudio}><VolumeIcon aria-hidden="true" /></ControlButton>
                <ProgressScrubber label="Volume" value={volume} max={1} disabled={disabled || !state.hasAudio} compact onChange={onVolumeChange} />
              </div>

              <div className="ml-auto flex items-center gap-1 @max-[760px]:col-span-3 @max-[760px]:col-start-1 @max-[760px]:row-start-2 @max-[760px]:w-full @max-[760px]:justify-between @max-[760px]:gap-0 @max-[320px]:flex-wrap @max-[320px]:justify-start">
                <SpeedMenu speed={playbackSpeed} onChange={onPlaybackSpeedChange} open={speedMenuOpen} onOpenChange={setSpeedMenuOpen} />
                <ControlButton label="Audio & subtitles" size="sm" className={opensPanel} onClick={onOpenTracks} aria-label={`Audio & subtitles, subtitles ${subtitleLabel === 'Off' ? 'off' : `in ${subtitleLabel}`}`} aria-haspopup="dialog" aria-expanded={Boolean(tracksOpen)}>
                  <Captions aria-hidden="true" className="size-4" /><span className="max-w-[110px] truncate text-[11px] @max-[760px]:hidden">{subtitleLabel}</span>
                </ControlButton>
                {onOpenSources ? <ControlButton label="Sources" size="sm" className={opensPanel} onClick={onOpenSources} aria-haspopup="dialog" aria-expanded={Boolean(sourcesOpen)}>
                  <Layers aria-hidden="true" className="size-4" />{sourceLabel ? <span className="text-[11px] @max-[760px]:hidden">{sourceLabel}</span> : null}
                </ControlButton> : null}
                <CopyStreamLink url={streamLink} />
                {onPictureInPicture ? <ControlButton label="Picture in picture" onClick={onPictureInPicture}><PictureInPicture2 aria-hidden="true" /></ControlButton> : null}
                <ControlButton label="Fullscreen" onClick={toggleFullscreen}><Maximize aria-hidden="true" /></ControlButton>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

/** The controls take one to three rows, so what sits above them asks how tall they are. */
function reportHeight(controls: HTMLDivElement | null) {
  const viewport = controls?.closest<HTMLElement>('.player-viewport')
  if (!controls || !viewport) return
  const size = new ResizeObserver(() => viewport.style.setProperty('--player-controls-room', `${controls.offsetHeight}px`))
  // Their padding counts too: Safari's bars and turning a phone change that on its own.
  size.observe(controls, { box: 'border-box' })
  return () => size.disconnect()
}
