import { expect, it } from 'vitest'
import { defaultAutoPlayback } from '@/store/auto-playback'
import { rankStreams } from '../auto-pick'
import type { PlayableStream } from '../types'
import { quickFixes } from './quick-fixes'

const source = (title: string, patch: object = {}) => ({ title: `Paper.Lanterns.2024.${title}`, url: `https://example.invalid/${title}`, ...patch })
const playing = source('2160p.WEB-DL.English.French-ALPHA\n18 GB')
const fixes = (others: PlayableStream[], now = playing, language = 'en', failed: string[] = []) => {
  const found = quickFixes(rankStreams([now, ...others], { ...defaultAutoPlayback, enabled: true, preferredResolution: 2160 }), now, language, failed)
  return Object.fromEntries(Object.entries(found).flatMap(([key, fix]) => fix ? [[key, fix.becomes]] : []))
}

it('offers nothing when no source is known to be different in the right way', () => {
  expect(fixes([])).toEqual({})
  expect(fixes([source('2160p.WEB-DL.English.French-ALPHA\n17 GB')])).toEqual({})
  expect(fixes([{ title: 'Something', url: 'https://example.invalid/x' }])).toEqual({})
  expect(fixes([source('2160p.WEB-DL.English.French-Alpha\n17 GB')])).toEqual({})
})
it('says what each one would change to', () => {
  expect(fixes([source('2160p.BluRay.English-BRAVO\n30 GB'), source('1080p.WEB-DL.English.French-ALPHA\n4.1 GB')])).toEqual({
    buffering: '1080p, 4.1 GB', language: '4K, English only', subtitles: '4K, Blu-ray',
  })
  expect(fixes([source('2160p.WEB-DL.English.French-BRAVO\n19 GB')])).toEqual({ subtitles: '4K, different release' })
})
it('finds the wanted language when this one lacks it', () => {
  const dubbed = source('1080p.WEB-DL.French-ALPHA\n4 GB')
  expect(fixes([source('1080p.WEB-DL.English.Spanish-ALPHA\n4 GB')], dubbed).language).toBe('1080p, English')
  expect(fixes([source('1080p.WEB-DL.English.Spanish-ALPHA\n4 GB')], dubbed, 'fr').language).toBeUndefined()
})
it('leaves out what already failed, has to download first or breaks a rule', () => {
  const small = source('1080p.WEB-DL.English.French-ALPHA\n4 GB')
  expect(fixes([small]).buffering).toBe('1080p, 4.0 GB')
  expect(fixes([small], playing, 'en', [small.url])).toEqual({})
  expect(fixes([{ ...small, name: '[RD download]' }])).toEqual({})
  expect(fixes([source('1080p.HDCAM.English-BRAVO\n2 GB')])).toEqual({})
})
it('finds sound that is more likely to play', () => {
  const cinema = source('2160p.BluRay.TrueHD.7.1.English-ALPHA\n40 GB')
  expect(fixes([source('2160p.WEB-DL.DDP5.1.English-ALPHA\n40 GB'), source('1080p.WEB-DL.AAC2.0.English-ALPHA\n39 GB')], cinema).sound).toBe('1080p, AAC sound')
  expect(fixes([source('2160p.WEB-DL.DDP5.1.English-ALPHA\n40 GB')], cinema).sound).toBe('4K, Dolby Digital Plus')
  expect(fixes([source('2160p.WEB-DL.DTS.English-ALPHA\n40 GB')], cinema).sound).toBeUndefined()
  expect(fixes([source('1080p.WEB-DL.AAC2.0.English-BRAVO\n4 GB')], source('1080p.WEB-DL.AAC2.0.English-ALPHA\n4 GB')).sound).toBe('1080p, different release')
  expect(fixes([source('2160p.BluRay.TrueHD.7.1.English-BRAVO\n40 GB')], source('1080p.WEB-DL.AAC2.0.English-ALPHA\n4 GB')).sound).toBeUndefined()
})
