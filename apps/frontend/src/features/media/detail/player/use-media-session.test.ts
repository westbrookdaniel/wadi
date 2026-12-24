import { renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useMediaSession } from './use-media-session'

afterEach(() => { vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, 'mediaSession') })

it('names the video for a lock screen, answers its buttons, and leaves nothing behind', () => {
  const handlers = new Map<string, MediaSessionActionHandler | null>()
  const session = { metadata: null as unknown, playbackState: 'none', setPositionState: vi.fn(), setActionHandler: (name: string, handler: MediaSessionActionHandler | null) => handlers.set(name, handler) }
  Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: session })
  vi.stubGlobal('MediaMetadata', class { constructor(init: object) { Object.assign(this, init) } })
  const props = { enabled: true, title: 'The Long Tide', line: 'S1 E2', playing: true, position: 5.4, duration: 100, speed: 1.5, onPlay: vi.fn(), onPause: vi.fn(), onSeek: vi.fn() }
  const hook = renderHook(next => useMediaSession(next), { initialProps: props })
  expect(session).toMatchObject({ metadata: { title: 'The Long Tide', artist: 'S1 E2' }, playbackState: 'playing' })
  expect(session.setPositionState).toHaveBeenLastCalledWith({ duration: 100, position: 5, playbackRate: 1.5 })
  handlers.get('pause')!({ action: 'pause' }); handlers.get('seekbackward')!({ action: 'seekbackward' }); handlers.get('seekto')!({ action: 'seekto', seekTime: 42 })
  expect(props.onPause).toHaveBeenCalledOnce(); expect(props.onSeek.mock.calls).toEqual([[0], [42]])
  // A live channel has no place to move to.
  hook.rerender({ ...props, playing: false, duration: 0 })
  expect(session.playbackState).toBe('paused'); expect(handlers.get('seekto')).toBeNull(); expect(handlers.get('play')).toBeTypeOf('function')
  hook.unmount(); expect(session.metadata).toBeNull(); expect([...handlers.values()].every(handler => handler === null)).toBe(true)
})
