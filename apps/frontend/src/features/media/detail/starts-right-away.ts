import { parseStreamMetadata } from './stream-metadata'
import type { PlayableStream } from './types'

/** Whether a source is on the viewer's debrid or usenet service already, has to be downloaded there first, or doesn't say. */
export type Start = 'ready' | 'download' | 'unknown'

/** The setting's own default, which means "work it out". Anything else was typed in and is taken literally. */
export const AUTOMATIC_MARKER = '⚡'
// Emoji presentation selectors must not make an otherwise identical marker miss.
const plain = (value: string) => value.normalize('NFC').replace(/[\uFE0E\uFE0F]/g, '')
export const isAutomatic = (indicator: string) => ['', AUTOMATIC_MARKER].includes(plain(indicator).trim())

// The short names Torrentio, Comet, MediaFusion, StremThru, Jackettio, Peerflix, Debridio and AIOStreams use for each service.
const service = '(?:RD|AD|PM|DL|TB|TRB|OC|ED|EN|PKP|PP|P\\.IO|PO|PUTIO|DR|DBD|ST|SR|SDR|TR|TI|TRN|UN)'
const said = {
  // Checked first, since "uncached" and "not ready" hold the other word.
  download: new RegExp([
    `\\[\\s*${service}\\s+download\\s*\\]`, // Torrentio, Peerflix, AIOStreams: [RD download]
    '\\b(?:un|non[ -]?)cached\\b', '\\bnot (?:yet )?cached\\b', // MediaFusion, Comet and hand-made layouts
    '❌\\s*not ready', // AIOStreams, Prism layout
    '⏳(?!\\s*\\d)', // MediaFusion, StremThru, AIOStreams. With a number it is a running time.
    '⬇\\s*[\\d.]+\\s*%', // Jackettio: how far the download is
    '🎟', // AIOStreams, minimal layout: 🎟️ against 🎫
  ].join('|'), 'iu'),
  ready: new RegExp([
    `\\[\\s*${service}\\s*\\+\\s*\\]`, // Torrentio, Jackettio, Peerflix, AIOStreams: [RD+]
    '⚡', // Comet, MediaFusion, StremThru, Debridio, AIOStreams, UsenetStreamer
    '\\bcached\\b',
    '\\(\\s*instant\\b[^)]*\\)', '\\(\\s*your media\\s*\\)', '\\bclick play to start\\b', // TorBox
    '🚀\\s*orion\\b', // Orion
    '🎫',
  ].join('|'), 'iu'),
}
/** Comet's [RD⬇️]. Only in the name: elsewhere addons put the arrow beside speeds and sizes. */
const downloadName = /⬇/u
/** StremThru and Jackettio leave the tag bare, [RD], for what isn't ready, but others use it for everything. */
const bareTag = new RegExp(`\\[\\s*${service}\\s*\\]`, 'u')

function detect(stream: PlayableStream): Start {
  const { name, title, description } = parseStreamMetadata(stream).raw
  // Not the file name: that is the release's own text, never the addon's.
  for (const text of [name, title, description]) {
    if (!text) continue
    const line = plain(text)
    if (said.download.test(line) || text === name && downloadName.test(line)) return 'download'
    if (said.ready.test(line)) return 'ready'
  }
  return 'unknown'
}

export function startState(stream: PlayableStream, indicator: string): Start {
  const found = detect(stream)
  if (isAutomatic(indicator)) return found
  if (Object.values(parseStreamMetadata(stream).raw).some(text => text && matchesMarker(text, indicator))) return 'ready'
  return found === 'ready' ? 'unknown' : found
}

/** True when the addon says something about this, even if only a service name nobody can be sure about. */
export const saysHowItStarts = (stream: PlayableStream) => detect(stream) !== 'unknown' || bareTag.test(plain(parseStreamMetadata(stream).raw.name ?? ''))

function matchesMarker(text: string, indicator: string) {
  const marker = plain(indicator).toLowerCase().trim()
  const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const before = /^[\p{L}\p{N}_]/u.test(marker) ? '(?<![\\p{L}\\p{N}_])' : ''
  const after = /[\p{L}\p{N}_]$/u.test(marker) ? '(?![\\p{L}\\p{N}_])' : ''
  return new RegExp(before + escaped + after, 'u').test(plain(text).toLowerCase())
}
