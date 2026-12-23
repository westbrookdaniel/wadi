import { expect, it } from 'vitest'
import { codecProblem, placeholderReason, recoveryLine } from './provider-status'
it('rejects short provider notices while preserving full videos and unknown short videos', () => {
  expect(placeholderReason({ name: 'Comet [TB⬇️]' }, 8)).toContain('not cached yet')
  expect(placeholderReason({ description: '1 GB' }, 8)).toContain('short provider notice')
  expect(placeholderReason({ description: '1 GB' }, 7200)).toBeNull()
  expect(placeholderReason({}, 8)).toBeNull()
  expect(placeholderReason({}, Infinity)).toBeNull()
})

it.each([
  ['The provider took too long to respond.', "MediaFusion didn't respond, so we're trying Comet"],
  ['HTTP 404: video link not found', "MediaFusion couldn't find this video, so we're trying Comet"],
  ['HTTP 403: refused', "MediaFusion wouldn't share this video, so we're trying Comet"],
  ['Something unexpected', "MediaFusion couldn't play this video, so we're trying Comet"],
])('puts "%s" in one plain line', (reason, line) => expect(recoveryLine(reason, 'MediaFusion', 'Comet')).toBe(line))

it('does not name the same addon twice or invent a missing name', () => {
  expect(recoveryLine('timed out', 'Comet', 'Comet')).toBe("Comet didn't respond, so we're trying another source")
  expect(recoveryLine('timed out')).toBe("That source didn't respond, so we're trying another source")
})

it('says which part of a video can’t play here, and leaves other warnings alone', () => {
  expect(codecProblem('Unsupported audio codec (ac3). ')).toBe('This source has sound this device can’t play.')
  expect(codecProblem('Unable to decode the video track codec (hevc). ')).toBe('This source has a picture this device can’t play.')
  expect(codecProblem('Reconnecting')).toBeNull()
})
