import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { PlayerChrome } from './player-chrome'
import { initialPlayerState } from './state'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

function props(): ComponentProps<typeof PlayerChrome> {
  return {
    mediaName: 'Test film',
    state: { ...initialPlayerState, status: 'loading', duration: 180, currentTime: 90, playing: true, hasAudio: true },
    episodeContext: null, hasEpisodeSwapper: true, forceVisible: false,
    subtitleLabel: 'Off', playbackSpeed: 1,
    onOpenEpisodeSwapper: vi.fn(), onOpenTracks: vi.fn(), onPlaybackSpeedChange: vi.fn(),
    onBack: vi.fn(), onTogglePlay: vi.fn(), onSeek: vi.fn(), onDragging: vi.fn(),
    onVolumeChange: vi.fn(), onToggleMute: vi.fn(),
  }
}

it('keeps controls pinned and interactive while rebuilding the stream after a seek', () => {
  const input = props()
  const { container, rerender } = render(<TooltipProvider><PlayerChrome {...input} /></TooltipProvider>)
  expect(container.querySelector('.player-chrome')).toHaveAttribute('data-visible', 'true')
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
  expect(input.onTogglePlay).toHaveBeenCalledOnce()
  const seek = screen.getByRole('slider', { name: 'Seek Test film' })
  expect(seek).toHaveAttribute('aria-disabled', 'false')
  fireEvent.keyDown(seek, { key: 'ArrowRight' })
  expect(input.onSeek).toHaveBeenCalledWith(95)
  fireEvent.click(screen.getByRole('button', { name: 'Mute' }))
  expect(input.onToggleMute).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'Choose episode' }))
  expect(input.onOpenEpisodeSwapper).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(input.onBack).toHaveBeenCalledOnce()
  rerender(<TooltipProvider><PlayerChrome {...input} state={{ ...input.state, status: 'ready' }} /></TooltipProvider>)
  expect(container.querySelector('.player-chrome')).toHaveAttribute('data-visible', 'false')
})

it('seeks once, where the timeline is let go', () => {
  vi.spyOn(HTMLElement.prototype, 'setPointerCapture').mockReturnValue()
  const input = props()
  const { container } = render(<TooltipProvider><PlayerChrome {...input} state={{ ...input.state, status: 'ready' }} /></TooltipProvider>)
  const timeline = screen.getByRole('slider', { name: 'Seek Test film' })
  timeline.getBoundingClientRect = () => ({ left: 0, width: 180 }) as DOMRect
  fireEvent.pointerDown(timeline, { button: 2, clientX: 20 })
  fireEvent.pointerUp(timeline, { button: 2, clientX: 20 })
  const finger = { pointerId: 1, buttons: 1 }, second = { pointerId: 2, buttons: 1 }
  fireEvent.pointerDown(timeline, { ...finger, clientX: 30 })
  fireEvent.pointerDown(timeline, { ...second, clientX: 10 })
  fireEvent.pointerMove(timeline, { ...finger, clientX: 400 })
  fireEvent.pointerMove(timeline, { ...second, clientX: 10 })
  fireEvent.pointerUp(timeline, { pointerId: 2, clientX: 10 })
  expect(timeline).toHaveAttribute('aria-valuenow', '180')
  expect(screen.getByText('3:00 / 3:00')).toBeInTheDocument()
  expect(container.querySelector('.player-chrome')).toHaveAttribute('data-visible', 'true')
  expect(input.onSeek).not.toHaveBeenCalled()
  expect(input.onDragging).toHaveBeenLastCalledWith(true)
  fireEvent.pointerUp(timeline, { pointerId: 1, clientX: 60 })
  expect(input.onDragging).toHaveBeenLastCalledWith(false)
  expect(input.onSeek).toHaveBeenCalledExactlyOnceWith(60)
  expect(timeline).toHaveAttribute('aria-valuenow', '90')

  // Such as a phone call, or a swipe the system takes over.
  fireEvent.pointerDown(timeline, { ...finger, clientX: 30 })
  fireEvent.pointerCancel(timeline, finger)
  fireEvent.pointerMove(timeline, { ...finger, clientX: 50 })
  expect(timeline).toHaveAttribute('aria-valuenow', '90')
  // The release went to a menu, so the next move has no button down.
  fireEvent.pointerDown(timeline, { ...finger, clientX: 30 })
  fireEvent.pointerMove(timeline, { pointerId: 1, buttons: 0, clientX: 50 })
  fireEvent.pointerUp(timeline, { pointerId: 1, clientX: 50 })
  expect(timeline).toHaveAttribute('aria-valuenow', '90')
  expect(input.onSeek).toHaveBeenCalledOnce()
})

it('lets go of the timeline without seeking when the video goes away meanwhile', () => {
  vi.spyOn(HTMLElement.prototype, 'setPointerCapture').mockReturnValue()
  const input = props(), player = (state: object) => <TooltipProvider><PlayerChrome {...input} state={{ ...input.state, ...state }} /></TooltipProvider>
  const { rerender } = render(player({ status: 'ready' })), timeline = screen.getByRole('slider', { name: 'Seek Test film' })
  timeline.getBoundingClientRect = () => ({ left: 0, width: 180 }) as DOMRect
  fireEvent.pointerDown(timeline, { pointerId: 1, buttons: 1, clientX: 30 })
  rerender(player({ status: 'loading', duration: 0, currentTime: 0 }))
  fireEvent.pointerUp(timeline, { pointerId: 1, clientX: 180 })
  rerender(player({ status: 'ready', duration: 60, currentTime: 5 }))
  expect(input.onSeek).not.toHaveBeenCalled()
  expect(timeline).toHaveAttribute('aria-valuenow', '5')
})

it('changes the volume while it is dragged', () => {
  vi.spyOn(HTMLElement.prototype, 'setPointerCapture').mockReturnValue()
  const input = props()
  render(<TooltipProvider><PlayerChrome {...input} /></TooltipProvider>)
  const volume = screen.getByRole('slider', { name: 'Volume' })
  volume.getBoundingClientRect = () => ({ left: 0, width: 100 }) as DOMRect
  fireEvent.pointerDown(volume, { pointerId: 1, buttons: 1, clientX: 50 })
  fireEvent.pointerMove(volume, { pointerId: 1, buttons: 1, clientX: 25 })
  fireEvent.pointerUp(volume, { pointerId: 1, clientX: 25 })
  expect(vi.mocked(input.onVolumeChange).mock.calls).toEqual([[.5], [.25]])
})

it('keeps navigation visible on initial load but waits for metadata before enabling playback', () => {
  const input = props()
  render(<TooltipProvider><PlayerChrome {...input} state={{ ...initialPlayerState, status: 'loading' }} /></TooltipProvider>)
  expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Fullscreen' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled()
  expect(screen.getByRole('slider', { name: 'Seek Test film' })).toHaveAttribute('aria-disabled', 'true')
})

it('shows skip controls independently and seeks to the segment end without toggling playback', () => {
  const input = props()
  const view = render(<TooltipProvider><PlayerChrome {...input} state={{ ...input.state, status: 'ready' }} skipSegment={{ type: 'intro', start: 0, end: 95 }} /></TooltipProvider>)
  expect(view.container.querySelector('.player-chrome')).toHaveAttribute('data-visible', 'false')
  fireEvent.click(screen.getByRole('button', { name: 'Skip intro' }))
  expect(input.onSeek).toHaveBeenCalledWith(95)
  expect(input.onTogglePlay).not.toHaveBeenCalled()
  view.rerender(<TooltipProvider><PlayerChrome {...input} /></TooltipProvider>)
  expect(screen.queryByRole('button', { name: 'Skip intro' })).not.toBeInTheDocument()
})


it('dismisses without seeking and expires after ten seconds despite equivalent rerenders', () => {
  vi.useFakeTimers()
  const input = { ...props(), state: { ...props().state, status: 'ready' as const } }
  const segment = { type: 'intro' as const, start: 0, end: 95 }
  const view = render(<TooltipProvider><PlayerChrome {...input} skipSegment={segment} /></TooltipProvider>)
  expect(screen.getByRole('group', { name: 'Skip segment' }).closest('.player-chrome')).toBeNull()
  act(() => vi.advanceTimersByTime(9000))
  view.rerender(<TooltipProvider><PlayerChrome {...input} skipSegment={{ ...segment }} /></TooltipProvider>)
  expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument()
  act(() => vi.advanceTimersByTime(1000))
  expect(screen.queryByRole('button', { name: 'Skip intro' })).not.toBeInTheDocument()
  view.rerender(<TooltipProvider><PlayerChrome {...input} /></TooltipProvider>)
  view.rerender(<TooltipProvider><PlayerChrome {...input} skipSegment={segment} /></TooltipProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
  expect(input.onSeek).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: 'Skip intro' })).not.toBeInTheDocument()
})

it('says which subtitles are on, and opens the panel for them', () => {
  const input = { ...props(), subtitleLabel: 'English' }
  const view = render(<TooltipProvider><PlayerChrome {...input} /></TooltipProvider>)
  const button = screen.getByRole('button', { name: 'Audio & subtitles, subtitles in English' })
  expect(button).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(button)
  expect(input.onOpenTracks).toHaveBeenCalledOnce()
  view.rerender(<TooltipProvider><PlayerChrome {...input} subtitleLabel="Off" tracksOpen /></TooltipProvider>)
  expect(screen.getByRole('button', { name: 'Audio & subtitles, subtitles off' })).toHaveAttribute('aria-expanded', 'true')
})

it('chooses a speed from a menu with the keyboard, and shows one set elsewhere', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  const input = { ...props(), playbackSpeed: 1.1 }
  const { container } = render(<TooltipProvider><PlayerChrome {...input} state={{ ...input.state, status: 'ready' }} /></TooltipProvider>)
  const button = screen.getByRole('button', { name: 'Playback speed, 1.1×' })
  button.focus(); fireEvent.keyDown(button, { key: 'Enter' })
  expect(await screen.findByRole('menuitemradio', { name: '1.1×' })).toHaveAttribute('aria-checked', 'true')
  expect(container.querySelector('.player-chrome')).toHaveAttribute('data-visible', 'true')
  fireEvent.click(screen.getByRole('menuitemradio', { name: '1.5×' }))
  expect(input.onPlaybackSpeedChange).toHaveBeenCalledWith(1.5)
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(input.onTogglePlay).not.toHaveBeenCalled()
})

it('tells the page how tall the controls are as they change', () => {
  let resized = () => {}
  vi.stubGlobal('ResizeObserver', class { constructor(changed: () => void) { resized = changed } observe() {} unobserve() {} disconnect() {} })
  const { container } = render(<TooltipProvider><div className="player-viewport"><PlayerChrome {...props()} /></div></TooltipProvider>)
  const room = () => container.querySelector<HTMLElement>('.player-viewport')!.style.getPropertyValue('--player-controls-room')
  const controls = container.querySelector('.player-bottom-controls')!
  for (const height of [136, 244]) {
    Object.defineProperty(controls, 'offsetHeight', { configurable: true, value: height }); resized()
    expect(room()).toBe(`${height}px`)
  }
})

it('shows a problem with the video, and picture in picture only where the browser has it', () => {
  const onPictureInPicture = vi.fn()
  const view = render(<TooltipProvider><PlayerChrome {...props()} state={{ ...props().state, warning: "This browser can't play that sound track. Choose another one." }} /></TooltipProvider>)
  expect(screen.getByText(/can't play that sound track/)).toBeInTheDocument(); expect(screen.queryByRole('button', { name: 'Picture in picture' })).toBeNull()
  view.rerender(<TooltipProvider><PlayerChrome {...props()} onPictureInPicture={onPictureInPicture} /></TooltipProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Picture in picture' })); expect(onPictureInPicture).toHaveBeenCalledOnce()
})

it('puts the channel under the title on a phone, and keeps the episode there on a wide screen', () => {
  const input = { ...props(), channelLine: '3 Harbour nights, S2 E4', episodeContext: { season: 2, episode: 4, title: 'Low tide' } }
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  const view = render(<TooltipProvider><PlayerChrome {...input} /></TooltipProvider>)
  expect(screen.getByText('3 Harbour nights, S2 E4')).toBeInTheDocument(); expect(screen.queryByText(/Low tide/)).toBeNull(); view.unmount()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  render(<TooltipProvider><PlayerChrome {...input} /></TooltipProvider>); expect(screen.getByText(/Low tide/)).toBeInTheDocument()
})
