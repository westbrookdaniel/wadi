import { expect, it } from 'vitest'
import { failureDetail, placeholderReason, recoveryLine } from './provider-status'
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

it.each([
  ["This browser can't decode the sound in this video (Dolby TrueHD).", "This device can't play its sound"],
  ["This browser can't decode the picture in this video (HEVC).", "This device can't play its format"],
  ['The browser blocked this link because it is not secure.', "The browser blocked its link, which isn't secure"],
])('puts "%s" in a few words beside the source', (reason, words) => expect(failureDetail(reason)).toBe(words))
