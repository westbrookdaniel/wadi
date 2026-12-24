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
