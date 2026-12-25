import { expect, it } from 'vitest'

import { sameChannel, sameMix } from './changes'
import { newMixSource, type ChannelInput, type ChannelTitle } from './channels'

const title = (id: string, more: Partial<ChannelTitle> = {}): ChannelTitle => ({ type: 'series', id, name: id, ...more })
const slot = { id: 's1', sources: [title('a')], days: [0, 4], start: '20:30', count: 2, order: 'upTo' as const }
const mix = newMixSource({ include: [{ kind: 'genre', value: 'comedy' }, { kind: 'country', value: 'Japan' }] })
const draft: ChannelInput = { name: 'Slow Sundays', number: 3, colour: 'blue', order: 'shuffle', mode: 'going', timeZone: 'UTC', sources: [title('a', { seasons: [1] }), title('b'), mix], slots: [slot] }

it.each<[string, Partial<ChannelInput>]>([
  ['a title taken out and put back, with a newer picture', { sources: [title('b', { poster: '/new.jpg' }), mix, title('a', { seasons: [1] })] }],
  ['titles found for a mix', { sources: [...draft.sources.slice(0, 2), { ...mix, titles: [title('c')], at: 'now' }] }],
  ['the same rules in another order', { sources: [...draft.sources.slice(0, 2), { ...mix, mix: { ...mix.mix, include: [...mix.mix.include].reverse() } }] }],
  ['a slot made again', { slots: [{ ...slot, id: 's2', days: [4, 0] }] }],
  ['a space after the name', { name: 'Slow Sundays ' }],
])('is the same after %s', (_, part) => expect(sameChannel(draft, { ...draft, ...part })).toBe(true))

it.each<[string, Partial<ChannelInput>]>([
  ['name', { name: 'Slow Mondays' }], ['number', { number: 4 }], ['colour', { colour: 'pink' }], ['order', { order: 'inOrder' }], ['mode', { mode: 'waits' }],
  ['titles', { sources: draft.sources.slice(1) }], ['seasons', { sources: [title('a', { seasons: [1, 2] }), ...draft.sources.slice(1)] }],
  ['rules of a mix', { sources: [...draft.sources.slice(0, 2), { ...mix, mix: { ...mix.mix, fresh: !mix.mix.fresh } }] }],
  ['others asked for in a mix', { sources: [...draft.sources.slice(0, 2), { ...mix, mix: { ...mix.mix, past: ['series:c'] } }] }],
  ['time of a slot', { slots: [{ ...slot, start: '21:00' }] }], ['shows in a slot', { slots: [{ ...slot, sources: [title('b')] }] }],
])('notices another %s', (_, part) => expect(sameChannel(draft, { ...draft, ...part })).toBe(false))

it('compares mixes by their rules', () => {
  expect(sameMix(newMixSource(), newMixSource())).toBe(true); expect(sameMix(newMixSource(), mix)).toBe(false)
})
