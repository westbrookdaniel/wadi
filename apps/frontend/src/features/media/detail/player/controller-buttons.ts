import type { Buttons } from '@/features/controller/buttons'
import { canControlPlayback, type PlayerState } from './state'

/** Where a jump is going. Several in a row add up, before the video has got to the first. */
let aim = { at: 0, seconds: 0 }

/** What a controller does over the video. The steps are those of the keyboard. */
export function playerButtons(focused: boolean, { state, controls, onTogglePlay, onSeek, own }: {
  state: PlayerState; controls: { visible: boolean; reveal: () => void; hide: () => void }; onTogglePlay: () => void; onSeek: (seconds: number) => void
  /** A channel's, which come first. */
  own?: Buttons
}): Buttons {
  const usable = canControlPlayback(state), seekable = usable && !state.live && state.duration > 0
  const by = (step: number) => seekable ? () => {
    const now = performance.now(), seconds = Math.min(Math.max((now - aim.at < 600 ? aim.seconds : state.currentTime) + step, 0), state.duration)
    aim = { at: now, seconds }
    controls.reveal(); onSeek(seconds)
  } : undefined
  const visible = controls.visible || !state.playing
  // What is offered over the video for a moment takes only A and B. The rest is still for the video.
  const offered = focused && Boolean(document.activeElement?.closest('[data-lands]'))
  const button = (run: (() => void) | undefined, label?: string) => run && { run, label: visible || focused && !offered ? label : undefined }
  const jumps = { lb: button(by(-30), '30 sec'), rb: button(by(30)) }
  if (focused && !offered) return { ...jumps, b: { label: 'Hide', run: () => { controls.hide(); (document.activeElement as HTMLElement | null)?.blur() } }, drifts: state.playing }
  const showControls = () => { controls.reveal(); document.querySelector<HTMLElement>('.player-toolbar button:not(:disabled)')?.focus({ preventScroll: true }) }
  return {
    ...jumps, a: button(usable && !offered ? () => { controls.reveal(); onTogglePlay() } : undefined, state.playing ? 'Pause' : 'Play'),
    left: button(by(-5), '5 sec'), right: button(by(5)), quiet: !visible && !offered,
    ...own ? { y: { label: 'Controls', run: showControls } } : { up: button(showControls, 'Controls'), down: button(showControls) },
    b: controls.visible && state.playing && !offered ? { label: 'Hide', run: controls.hide } : undefined,
    ...own, ...own?.a && { quiet: false },
  }
}
