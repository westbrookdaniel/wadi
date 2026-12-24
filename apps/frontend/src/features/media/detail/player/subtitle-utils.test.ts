import { describe, expect, it } from 'vitest'

import { languageCloseness, languageName, normalizeLanguage, parseSubtitleText } from './subtitle-utils'

describe('parseSubtitleText', () => {
  it('parses BOM-prefixed WebVTT cues', () => {
    const text = '\uFEFFWEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello'
    expect(parseSubtitleText(text)).toEqual([
      { start: 0, end: 1, text: 'Hello' },
    ])
  })

  it('parses WebVTT cues with trailing settings on end timestamp', () => {
    const text = 'WEBVTT\n\n00:00:01.100 --> 00:00:02.200 line:90%\nHola'
    expect(parseSubtitleText(text)).toEqual([
      { start: 1.1, end: 2.2, text: 'Hola' },
    ])
  })

  it('parses SRT cues', () => {
    const text = '1\n00:00:05,000 --> 00:00:06,500\nBonjour'
    expect(parseSubtitleText(text)).toEqual([
      { start: 5, end: 6.5, text: 'Bonjour' },
    ])
  })
})

it('removes legacy formatting, preserves line breaks and decodes entities safely', () => {
  expect(parseSubtitleText('1\n00:00:01,000 --> 00:00:03,000\n<font face="Trebuchet MS" size="24">Hello &amp; goodbye.</font>\n<i>Second line.</i>')).toEqual([{ start: 1, end: 3, text: 'Hello & goodbye.\nSecond line.' }])
})

it('copes with old Mac line breaks, spaces on empty lines and a missing empty line', () => {
  expect(parseSubtitleText('1\r00:00:01,000 --> 00:00:02,000\rOne\r \r2\r00:00:03,000 --> 00:00:04,000\rTwo\r3\r00:00:05,000 --> 00:00:06,000\rThree').map(cue => cue.text)).toEqual(['One', 'Two', 'Three'])
})

it('reads the spoken lines of an SSA or ASS file', () => {
  const file = `[Script Info]
Title: Synthetic
[V4+ Styles]
Format: Name, Fontname
Style: Default,Arial
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Comment: 0,0:00:00.00,0:00:09.00,Default,,0,0,0,,Not shown
Dialogue: 0,0:00:03.50,0:00:05.00,Default,,0,0,0,,Later
Dialogue: 0,0:00:01.00,0:00:02.25,Default,,0,0,0,,{\\an8\\i1}Well, yes{\\i0}\\Nand no
Dialogue: 0,0:00:01.00,0:00:02.25,Default,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100{\\p0}
`
  expect(parseSubtitleText(file)).toEqual([{ start: 1, end: 2.25, text: 'Well, yes\nand no' }, { start: 3.5, end: 5, text: 'Later' }])
})

it('reads any file in linear time, and stops at an amount no real one has', () => {
  const started = performance.now(), time = '00:00:01,000 --> 00:00:02,000\n'
  for (const part of ['<', '{\\', '<br ', '{', '&', '<br\t\t']) {
    parseSubtitleText(time + part.repeat(1_000_000))
    parseSubtitleText(`[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,,,0,0,0,,${part.repeat(1_000_000)}`)
  }
  parseSubtitleText(time + '<br' + ' '.repeat(1_000_000)); normalizeLanguage(' '.repeat(1_000_000) + 'x' + ' '.repeat(1_000_000) + 'x')
  expect(performance.now() - started).toBeLessThan(3000)
  const many = parseSubtitleText(`${time}a\n`.repeat(60_000))
  expect(many).toHaveLength(50_000)
  expect(parseSubtitleText(time + 'a'.repeat(9000))[0].text).toHaveLength(5000)
})

it('leaves nothing in a line that a page could run, and shows it as words', () => {
  expect(parseSubtitleText('00:00:01.000 --> 00:00:02.000\n<script>alert(1)</script><img src=x onerror=alert(1)>Hi &lt;b&gt;')[0].text).toBe('alert(1)Hi <b>')
})

it('knows a language by any of its codes, and by name', () => {
  expect(['eng', 'EN', 'English', 'English [SDH]'].map(normalizeLanguage)).toEqual(['en', 'en', 'en', 'en'])
  expect(['cze', 'gre', 'pob', 'zht', 'jap', 'Portuguese (Brazil)', ''].map(normalizeLanguage)).toEqual(['cs', 'el', 'pt-br', 'zh-hant', 'ja', 'pt-br', ''])
  expect(['jpn', 'pob', 'und', '', 'nonsense!'].map(languageName)).toEqual(['Japanese', 'Brazilian Portuguese', 'Unknown language', 'Unknown language', 'Unknown language'])
  expect([['eng', 'en'], ['por', 'pob'], ['zht', 'zhs'], ['chi', 'zht'], ['nob', 'nor'], ['en', 'fr']].map(([a, b]) => languageCloseness(a, b))).toEqual([2, 1, 0, 1, 2, 0])
})
