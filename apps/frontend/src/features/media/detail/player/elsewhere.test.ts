import { expect, it } from 'vitest'
import { defaultAutoPlayback } from '@/store/auto-playback'
import { rankStreams } from '../auto-pick'
import type { PlayableStream } from '../types'
import { elsewhere, triedKey } from './elsewhere'

const source = (title: string, patch: object = {}): PlayableStream => ({ title: `Paper.Lanterns.2024.${title}`, url: `https://example.invalid/${title}`, ...patch })
const playing = source('1080p.WEB-DL.English-ALPHA\n4 GB')
const find = (type: 'audio' | 'subtitles', others: PlayableStream[], more: Partial<Parameters<typeof elsewhere>[2]> = {}) =>
  elsewhere(type, rankStreams([playing, ...others], { ...defaultAutoPlayback, enabled: true }), { playing, has: ['eng'], heard: 'eng', wanted: [], failed: [], tried: [], ...more })
const names = (...input: Parameters<typeof find>) => find(...input).map(row => row.name)

it('offers one source for each language this file lacks, those someone wants first', () => {
  const both = source('1080p.WEB-DL.English.French.Spanish-BRAVO\n5 GB'), japanese = source('1080p.WEB-DL.Japanese-CHARLIE\n2 GB')
  expect(names('audio', [both, japanese])).toEqual(['French', 'Japanese', 'Spanish'])
  expect(names('audio', [both, japanese], { wanted: ['spa', 'jpn'] })).toEqual(['Spanish', 'Japanese', 'French'])
  expect(find('audio', [japanese])).toEqual([{ language: 'ja', name: 'Japanese', stream: japanese, becomes: '1080p, 2.0 GB' }])
})
it('leaves out sources that failed, or turned out not to have it', () => {
  const japanese = source('1080p.WEB-DL.Japanese-CHARLIE\n2 GB')
  expect(names('audio', [japanese], { failed: [japanese.url] })).toEqual([])
  expect(names('audio', [japanese], { tried: [triedKey('audio', 'ja', japanese.url)] })).toEqual([])
})
it('only offers subtitles with sound someone follows', () => {
  expect(names('subtitles', [source('1080p.WEB-DL.Japanese.French.Subs-BRAVO')])).toEqual([])
  expect(names('subtitles', [source('1080p.WEB-DL.French.Subs-BRAVO'), source('720p.WEB-DL-CHARLIE', { subtitles: [{ id: 'a', lang: 'ger', url: 'https://example.invalid/a.srt' }] })])).toEqual(['French', 'German'])
})
it('offers several languages when the source does not name them, unless this file already has several', () => {
  const dual = source('1080p.BluRay.Dual-Audio.Multi-Subs-BRAVO')
  expect(names('audio', [dual])).toEqual(['Several languages']); expect(names('subtitles', [dual])).toEqual(['Several languages'])
  expect(names('audio', [dual], { has: ['eng', 'jpn'] })).toEqual([])
})
