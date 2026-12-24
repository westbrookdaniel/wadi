import { startState } from './starts-right-away'
import { parseStreamMetadata } from './stream-metadata'
import type { PlayableStream } from './types'

export function placeholderReason(stream: PlayableStream | undefined, duration: number) {
  if (!stream || !Number.isFinite(duration) || duration <= 0 || duration > 30) return null
  const advertisedSize = parseStreamMetadata(stream).sizeBytes.value
  if (startState(stream, '') !== 'download' && !(advertisedSize && advertisedSize >= 50_000_000)) return null
  return 'This source returned a short provider notice instead of the video. It is likely not cached yet on the debrid service. Try a cached source.'
}

/** Turn a detailed failure reason into the end of "MediaFusion ...". */
function failurePhrase(reason: string) {
  if (/cached|provider notice/i.test(reason)) return "doesn't have this video ready yet"
  if (/web page/i.test(reason)) return 'sent a web page instead of a video'
  if (/\b410\b|expired/i.test(reason)) return 'sent a link that has expired'
  if (/\b429\b/.test(reason)) return 'is limiting requests'
  if (/took too long|timed? ?out/i.test(reason)) return "didn't respond"
  if (/\b404\b/.test(reason)) return "couldn't find this video"
  if (/\b40[13]\b/.test(reason)) return "wouldn't share this video"
  if (/HTTP [45]|\b5\d\d\b/.test(reason)) return 'returned an error'
  if (/could not be reached|network|failed to fetch/i.test(reason)) return "couldn't be reached"
  return "couldn't play this video"
}

/** The same reason as a few words beside the source. Never repeats the raw text, which can hold a private link. */
export function failureDetail(reason: string) {
  if (/cached|provider notice/i.test(reason)) return 'Sent a placeholder clip, not the video'
  if (/web page/i.test(reason)) return 'Sent a web page, not a video'
  if (/took too long|timed? ?out/i.test(reason)) {
    const seconds = /\((\d+) seconds\)/.exec(reason)?.[1]
    return seconds ? `No response after ${seconds} seconds` : 'No response'
  }
  if (/\b410\b|expired/i.test(reason)) return 'Link expired'
  if (/\b404\b/.test(reason)) return 'Video not found'
  if (/\b40[13]\b/.test(reason)) return 'Refused to share the video'
  if (/\b429\b/.test(reason)) return 'Limiting requests, try again later'
  if (/HTTP [45]|\b5\d\d\b/.test(reason)) return 'The provider returned an error'
  if (/could not be reached|failed to fetch/i.test(reason)) return "Couldn't be reached"
  if (/network|connection/i.test(reason)) return 'The connection failed'
  if (needsConversion(reason)) return 'Needs conversion, which is turned off'
  if (/before the end/i.test(reason)) return 'Stopped before the end'
  if (/live stream|channel/i.test(reason)) return 'The channel stopped'
  if (/replaced the video/i.test(reason)) return 'Changed the video partway through'
  if (/read or converted/i.test(reason)) return "Couldn't be read or converted"
  if (/not secure/i.test(reason)) return "The browser blocked its link, which isn't secure"
  if (/decode the sound/i.test(reason)) return "This device can't play its sound"
  if (/convert|decode|codec/i.test(reason)) return "This device can't play its format"
  if (/readable/i.test(reason)) return "Didn't send a readable video"
  return "Couldn't play this video"
}

/** What a player says about a track it can't play, in plain words. Null when it isn't about that. */
export function codecProblem(warning: string) {
  const track = /(video|audio) (track )?codec/i.exec(warning)?.[1]
  return track ? `This source has ${track.toLowerCase() === 'audio' ? 'sound' : 'a picture'} ${/iPhone|Android.*Mobile/i.test(navigator.userAgent) ? 'your phone' : 'this device'} can’t play.` : null
}

export const needsConversion = (reason: string) => /enable conversion|needs audio or video conversion/i.test(reason)

/** Problems on this computer, which another source would not fix. */
export function localFailure(reason: string) {
  if (/computer is offline/i.test(reason)) return { title: "You're offline", advice: 'The video carries on from the same place once you reconnect.' }
  if (/disk space/i.test(reason)) return { title: 'This computer is out of space', advice: 'Wadi needs a little free disk space while a video plays. Free some up, then try again.' }
  if (/Local media service|bundled media converter/i.test(reason)) return { title: "Wadi's video player stopped", advice: 'Try again. If it keeps happening, restart Wadi.' }
  return null
}

export function recoveryLine(reason: string, from?: string, to?: string) {
  return `${from ?? 'That source'} ${failurePhrase(reason)}, so we're trying ${to && to !== from ? to : 'another source'}`
}
