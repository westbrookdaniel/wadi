import { expect, it } from 'vitest'
import { mixInto } from './output-channels'

const mix = (levels: number[], channels: number) => [...mixInto(levels.map(level => new Float32Array([level])), channels)].map(level => Math.round(level * 100) / 100)

it('fits sound to the speakers there are, without losing the voices in the centre', () => {
  expect(mix([.5], 2)).toEqual([.5, .5])
  expect(mix([.1, .2, .5, .9, .4, 0], 2)).toEqual([.74, .55])
  expect(mix([.1, .2, .5, .4, 0], 2)).toEqual([.74, .55])
  expect(mix([.1, .2, .5, .9, .4, 0, .4, 0], 2)).toEqual([1.02, .55])
  expect(mix([.2, .4, .6, .8], 2)).toEqual([.4, .6])
  expect(mix([.2, .4], 1)).toEqual([.3])
  expect(mix([.5], 6)).toEqual([0, 0, .5, 0, 0, 0])
  expect(mix([.1, .2], 6)).toEqual([.1, .2, 0, 0, 0, 0])
  expect(mix([.1, .2, .3, .4], 6)).toEqual([.1, .2, 0, 0, .3, .4])
})

it('weaves the channels together', () => {
  expect([...mixInto([new Float32Array([1, 2]), new Float32Array([3, 4]), new Float32Array(2)], 2)]).toEqual([1, 3, 2, 4])
})
