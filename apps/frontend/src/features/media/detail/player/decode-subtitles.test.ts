import { expect, it } from 'vitest'
import { decodeSubtitles } from './decode-subtitles'

const bytes = (...values: number[]) => new Uint8Array(values)
const wide = (text: string, little: boolean) => new Uint8Array([...text].flatMap(letter => { const code = letter.charCodeAt(0), pair = [code & 255, code >> 8]; return little ? pair : pair.reverse() }))

it('believes the file itself first', () => {
  expect(decodeSubtitles(new TextEncoder().encode('\uFEFFÉté'), 'text/plain; charset=windows-1251', 'fre')).toBe('Été')
  expect(decodeSubtitles(bytes(0xff, 0xfe, ...wide('Да', true)), null, 'rus')).toBe('Да')
  expect(decodeSubtitles(bytes(0xfe, 0xff, ...wide('Да', false)), null, 'rus')).toBe('Да')
  expect(decodeSubtitles(wide('1\n00:00:01 Да', true), null, 'rus')).toBe('1\n00:00:01 Да')
})
it('then what the server says, unless servers say that about everything', () => {
  expect(decodeSubtitles(bytes(0xc4, 0xe0), 'text/plain; charset="windows-1251"', 'eng')).toBe('Да')
  expect(decodeSubtitles(bytes(0xc4, 0xe0), 'text/plain; charset=iso-8859-1', 'rus')).toBe('Да')
  expect(decodeSubtitles(bytes(0xc9, 0x74, 0xe9), 'text/plain; charset=made-up', 'fre')).toBe('Été')
})
it('then what files in that language usually were', () => {
  expect(decodeSubtitles(bytes(0xb3, 0xf3, 0x9c, 0xe6), null, 'pol')).toBe('łóść')
  expect(decodeSubtitles(bytes(0xed, 0xe1, 0xe9), null, 'gre')).toBe('ναι')
  expect(decodeSubtitles(bytes(0xf0, 0xfe), null, 'tur')).toBe('ğş')
  expect(decodeSubtitles(bytes(0x82, 0xcd, 0x82, 0xa2), null, 'jpn')).toBe('はい')
  expect(decodeSubtitles(bytes(0xa7, 0x41), null, 'zht')).toBe('你')
  expect(decodeSubtitles(bytes(0xc4, 0xe3), null, 'zhs')).toBe('你')
  expect(decodeSubtitles(bytes(0xb3, 0xd7), null, 'kor')).toBe('네')
  expect(decodeSubtitles(bytes(0x93, 0x48, 0x69, 0x94), null, 'und')).toBe('“Hi”')
})
