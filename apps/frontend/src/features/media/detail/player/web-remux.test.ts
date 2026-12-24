import { Mp4OutputFormat, NullTarget, Output } from 'mediabunny'
import { expect, it } from 'vitest'

it('can still end a piece of video before the next keyframe, which mediabunny offers to itself only', () => {
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'fragmented' }), target: new NullTarget() })
  expect((output as unknown as { _muxer: { forceFragmentFinalization?: unknown } })._muxer.forceFragmentFinalization).toBeTypeOf('function')
})
