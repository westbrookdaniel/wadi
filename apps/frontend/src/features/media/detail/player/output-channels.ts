/** Surround sound only where the current output has the speakers for it. */
export function outputChannels() {
  if (typeof AudioContext === 'undefined') return 2
  const context = new AudioContext()
  const channels = context.destination.maxChannelCount
  void context.close()
  return channels >= 6 ? 6 : 2
}

const HALF = Math.SQRT1_2
/** Which channels each speaker plays, and how loud, for the usual order: left, right, centre, bass, then the ones behind. */
function speakers(from: number, to: number): Array<Array<[channel: number, gain: number]>> {
  if (to === 1) return [speakers(from, 2).flatMap(side => side.map(([channel, gain]): [number, number] => [channel, gain / 2]))]
  if (to === 2) return [0, 1].map(side => {
    if (from === 1) return [[0, 1]]
    if (from === 4) return [[side, .5], [side + 2, .5]]
    const behind = from === 5 ? [3] : from === 8 ? [4, 6] : from >= 6 ? [4] : []
    return [[side, 1], ...from > 2 ? [[2, HALF] satisfies [number, number]] : [], ...behind.map((first): [number, number] => [side + first, HALF])]
  })
  if (from === 1) return Array.from({ length: to }, (_, speaker) => speaker === 2 ? [[0, 1]] : [])
  const at = from === 4 ? [0, 1, -1, -1, 2, 3] : from === 5 ? [0, 1, 2, -1, 3, 4] : [0, 1, 2, 3, 4, 5]
  return Array.from({ length: to }, (_, speaker) => at[speaker] >= 0 && at[speaker] < from ? [[at[speaker], 1]] : [])
}

/** Fits sound to a number of speakers and weaves its channels together. Broadcasts can change theirs partway through. */
export function mixInto(planes: Float32Array[], channels: number) {
  const mixed = new Float32Array(planes[0].length * channels)
  speakers(planes.length, channels).forEach((parts, speaker) => {
    for (const [channel, gain] of parts) for (let i = 0, plane = planes[channel]; i < plane.length; i++) mixed[i * channels + speaker] += plane[i] * gain
  })
  return mixed
}
