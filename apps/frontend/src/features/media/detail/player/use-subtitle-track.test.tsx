import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useSubtitleTrack } from './use-subtitle-track'
vi.mock('../stream-playback', () => ({ buildSubtitleProxyUrl: async (url: string) => url }))
afterEach(() => vi.unstubAllGlobals())
const subtitle = (text: string) => new Response(`1\n00:00:00,000 --> 00:02:00,000\n${text}\n`)
it('changes language, clears old captions immediately, rejects late responses and handles off/on', async () => {
  let old!: (value: unknown) => void
  const fetcher = vi.fn().mockResolvedValueOnce(subtitle('English')).mockImplementationOnce(() => new Promise(resolve => { old = resolve })).mockImplementation(async () => subtitle('Spanish'))
  vi.stubGlobal('fetch', fetcher)
  const view = renderHook(({ url }) => useSubtitleTrack({ url }), { initialProps: { url: 'english' as string | undefined } })
  await waitFor(() => expect(view.result.current.cues[0]?.text).toBe('English'))
  view.rerender({ url: 'delayed' })
  expect(view.result.current.cues).toEqual([])
  await waitFor(() => expect(old).toBeDefined())
  view.rerender({ url: 'spanish' })
  await waitFor(() => expect(view.result.current.cues[0]?.text).toBe('Spanish'))
  await act(async () => old(subtitle('Stale')))
  expect(view.result.current.cues[0]?.text).toBe('Spanish')
  expect(fetcher.mock.calls[1][1].signal.aborted).toBe(true)
  view.rerender({ url: undefined }); expect(view.result.current.cues).toEqual([])
  view.rerender({ url: 'english' })
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(4))
})
it('says when a file cannot be read or has no words in it', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => { if (url === 'gone') throw new Error('offline'); return new Response(url === 'empty' ? '<html>Not here</html>' : 'WEBVTT', { status: url === 'missing' ? 404 : 200 }) }))
  for (const url of ['gone', 'missing', 'empty']) {
    const view = renderHook(() => useSubtitleTrack({ url }))
    await waitFor(() => expect(view.result.current.failed).toBe(true))
    view.unmount()
  }
})
it('gives up on a file that is far too large, or never comes, and hangs up', async () => {
  let sent = 0
  const signals: AbortSignal[] = []
  vi.stubGlobal('fetch', vi.fn((url: string, { signal }: { signal: AbortSignal }) => {
    signals.push(signal)
    if (url === 'endless') return Promise.resolve(new Response(new ReadableStream({ pull(out) { sent += 2 ** 20; out.enqueue(new Uint8Array(2 ** 20)) } })))
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
  }))
  const endless = renderHook(() => useSubtitleTrack({ url: 'endless' }))
  await waitFor(() => expect(endless.result.current.failed).toBe(true))
  expect(sent).toBeLessThan(14 * 2 ** 20); expect(signals[0].aborted).toBe(true)
  endless.unmount()
  vi.useFakeTimers()
  const silent = renderHook(() => useSubtitleTrack({ url: 'silent' }))
  await act(() => vi.advanceTimersByTimeAsync(19_000)); expect(silent.result.current.failed).toBe(false)
  await act(() => vi.advanceTimersByTimeAsync(2000)); expect(silent.result.current.failed).toBe(true)
  silent.unmount(); vi.useRealTimers()
})
it('keeps reading subtitles that are still arriving from the video, without an error while there are none', async () => {
  vi.useFakeTimers()
  const answers = ['WEBVTT\n\n', 'WEBVTT\n\n00:01.000 --> 00:02.000\nOne\n', 'WEBVTT\n\n00:01.000 --> 00:02.000\nOne\n\n00:03.000 --> 00:04.000\nTwo\n']
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => answers.length > 1 ? answers.shift() : answers[0] })))
  const view = renderHook(() => useSubtitleTrack({ url: 'http://127.0.0.1/subtitle3.vtt', growing: true }))
  await act(() => vi.advanceTimersByTimeAsync(100))
  expect(view.result.current).toMatchObject({ cues: [], failed: false })
  await act(() => vi.advanceTimersByTimeAsync(4000))
  expect(view.result.current.cues.map(cue => cue.text)).toEqual(['One', 'Two'])
  view.unmount()
  vi.useRealTimers()
})
it('takes the lines from a player that reads them itself, without asking the network, and lets go of them', () => {
  vi.stubGlobal('fetch', vi.fn())
  let show: (cues: Array<{ start: number; end: number; text: string }>) => void = () => {}
  const stop = vi.fn(), watch = vi.fn((next: typeof show) => { show = next; return stop }), line = (text: string) => ({ start: 1, end: 2, text })
  const view = renderHook(({ url }) => useSubtitleTrack({ url, growing: true, watch }), { initialProps: { url: 'in-file:1/2' as string | undefined } })
  expect(view.result.current).toMatchObject({ cues: [], failed: false })
  act(() => show([line('One')])); act(() => show([line('One'), line('Two')]))
  expect(view.result.current.cues.map(cue => cue.text)).toEqual(['One', 'Two']); expect(watch).toHaveBeenCalledOnce()
  view.rerender({ url: undefined }); expect(view.result.current.cues).toEqual([]); expect(stop).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled()
  view.unmount()
})
