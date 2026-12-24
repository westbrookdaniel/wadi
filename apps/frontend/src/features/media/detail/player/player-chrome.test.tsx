import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { PlayerChrome } from './media-player-page'
import { initialPlayerState } from './state'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

function props(): ComponentProps<typeof PlayerChrome> {
  return {
    mediaName: 'Test film',
    state: { ...initialPlayerState, status: 'loading', duration: 180, currentTime: 90, playing: true, hasAudio: true },
    warning: null, episodeContext: null, hasEpisodeSwapper: true, forceVisible: false,
    subtitleLabel: 'Off', playbackSpeed: 1, castReady: false, castConnected: false, castUnavailableReason: null,
    onOpenEpisodeSwapper: vi.fn(), onOpenTracks: vi.fn(), onPlaybackSpeedChange: vi.fn(),
    onCastToggle: vi.fn(), onBack: vi.fn(), onTogglePlay: vi.fn(), onSeek: vi.fn(),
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

it('hides unsupported cast speed and audio-track controls while keeping cast playback controls', () => {
  const input = props()
  const view = render(<TooltipProvider><PlayerChrome {...input} castReady castConnected /></TooltipProvider>)
  expect(screen.queryByRole('button', { name: /^Playback speed/ })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Stop casting' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled()
  expect(screen.getByRole('button', { name: /^Audio & subtitles/ })).toBeEnabled()
  view.rerender(<TooltipProvider><PlayerChrome {...input} /></TooltipProvider>)
  expect(screen.getByRole('button', { name: /^Playback speed/ })).toBeInTheDocument()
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

it('says in plain words what a phone can’t play, with one way out', () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)')
  const onClick = vi.fn()
  const { container } = render(<TooltipProvider><PlayerChrome {...props()} warning="Unsupported audio codec (ac3). " wayOut={{ label: 'Open in VLC', onClick }} /></TooltipProvider>)
  expect(screen.getByText('This source has sound your phone can’t play.')).toBeInTheDocument(); expect(container.textContent).not.toContain('ac3')
  fireEvent.click(screen.getByRole('button', { name: 'Open in VLC' })); expect(onClick).toHaveBeenCalledOnce()
  vi.restoreAllMocks()
})

it('passes on other warnings as they are, without a way out', () => {
  render(<TooltipProvider><PlayerChrome {...props()} warning="Playback was interrupted." wayOut={{ label: 'Open in VLC', onClick: vi.fn() }} /></TooltipProvider>)
  expect(screen.getByText('Playback was interrupted.')).toBeInTheDocument(); expect(screen.queryByRole('button', { name: 'Open in VLC' })).toBeNull()
})

it('puts the channel under the title on a phone, and keeps the episode there on a wide screen', () => {
  const input = { ...props(), channelLine: '3 Harbour nights, S2 E4', episodeContext: { season: 2, episode: 4, title: 'Low tide' } }
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  const view = render(<TooltipProvider><PlayerChrome {...input} /></TooltipProvider>)
  expect(screen.getByText('3 Harbour nights, S2 E4')).toBeInTheDocument(); expect(screen.queryByText(/Low tide/)).toBeNull(); view.unmount()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  render(<TooltipProvider><PlayerChrome {...input} /></TooltipProvider>); expect(screen.getByText(/Low tide/)).toBeInTheDocument()
})
