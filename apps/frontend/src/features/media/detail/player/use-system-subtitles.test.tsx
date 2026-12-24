import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useSystemSubtitles } from './use-system-subtitles'

afterEach(() => vi.unstubAllGlobals())

it('lends the subtitles to the system player, with their delay, and only while it has the video', () => {
  vi.stubGlobal('VTTCue', class { constructor(readonly startTime: number, readonly endTime: number, readonly text: string) {} })
  const cues: VTTCue[] = [], track = { mode: 'disabled', cues, addCue: (cue: VTTCue) => cues.push(cue), removeCue: (cue: VTTCue) => cues.splice(cues.indexOf(cue), 1) }
  const video = Object.assign(document.createElement('video'), { addTextTrack: vi.fn(() => track) })
  const list = [{ start: 1, end: 2, text: 'EARLY' }, { start: 10, end: 12, text: 'HELLO' }], videoRef = { current: video as unknown as HTMLVideoElement }
  const hook = renderHook(({ delay }) => useSystemSubtitles(videoRef, list, delay), { initialProps: { delay: 0 } })
  expect(video.addTextTrack).not.toHaveBeenCalled()
  act(() => { video.dispatchEvent(new Event('webkitbeginfullscreen')) })
  expect(track.mode).toBe('showing'); expect(cues).toMatchObject([{ startTime: 1 }, { startTime: 10, endTime: 12, text: 'HELLO' }])
  hook.rerender({ delay: -3 }); expect(cues).toMatchObject([{ startTime: 7, endTime: 9 }])
  act(() => { video.dispatchEvent(new Event('webkitendfullscreen')) })
  expect(track.mode).toBe('disabled'); expect(cues).toEqual([]); expect(video.addTextTrack).toHaveBeenCalledOnce()
  hook.unmount()
})
