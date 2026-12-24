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

it('adds the lines that arrive while the system plays, and leaves those it has alone', () => {
  vi.stubGlobal('VTTCue', class { constructor(readonly startTime: number, readonly endTime: number, readonly text: string) {} })
  const cues: VTTCue[] = [], track = { mode: 'disabled', cues, addCue: vi.fn((cue: VTTCue) => cues.push(cue)), removeCue: vi.fn((cue: VTTCue) => cues.splice(cues.indexOf(cue), 1)) }
  const videoRef = { current: Object.assign(document.createElement('video'), { addTextTrack: () => track }) as unknown as HTMLVideoElement }
  const one = { start: 1, end: 2, text: 'ONE' }, two = { start: 3, end: 4, text: 'TWO' }
  const hook = renderHook(({ lines }) => useSystemSubtitles(videoRef, lines, 0), { initialProps: { lines: [] as typeof one[] } })
  act(() => { videoRef.current.dispatchEvent(new Event('webkitbeginfullscreen')) }); expect(cues).toEqual([])
  hook.rerender({ lines: [one] }); const [first] = cues; hook.rerender({ lines: [one, two] })
  expect(cues.map(cue => cue.text)).toEqual(['ONE', 'TWO']); expect(cues[0]).toBe(first); expect(track.addCue).toHaveBeenCalledTimes(2); expect(track.removeCue).not.toHaveBeenCalled()
  // Another track.
  hook.rerender({ lines: [{ start: 1, end: 2, text: 'UNO' }] }); expect(cues.map(cue => cue.text)).toEqual(['UNO'])
  hook.rerender({ lines: [] }); expect(cues).toEqual([]); expect(track.mode).toBe('disabled')
  hook.unmount()
})

it('gives the system words rather than markup, and the same words once', () => {
  vi.stubGlobal('VTTCue', class { constructor(readonly startTime: number, readonly endTime: number, readonly text: string) {} })
  const cues: VTTCue[] = [], track = { mode: 'disabled', cues, addCue: (cue: VTTCue) => cues.push(cue), removeCue: (cue: VTTCue) => cues.splice(cues.indexOf(cue), 1) }
  const videoRef = { current: Object.assign(document.createElement('video'), { addTextTrack: () => track }) as unknown as HTMLVideoElement }
  const sign = { start: 1, end: 2, text: '<c.big>5 < 6 & &lt;b>' }
  const hook = renderHook(() => useSystemSubtitles(videoRef, [sign, { ...sign }], 0))
  act(() => { videoRef.current.dispatchEvent(new Event('webkitbeginfullscreen')) })
  expect(cues.map(cue => cue.text)).toEqual(['&lt;c.big>5 &lt; 6 &amp; &amp;lt;b>'])
  hook.unmount()
})
