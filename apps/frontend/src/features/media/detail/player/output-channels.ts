/** Surround sound only where the current output has the speakers for it. */
export function outputChannels() {
  if (typeof AudioContext === 'undefined') return 2
  const context = new AudioContext()
  const channels = context.destination.maxChannelCount
  void context.close()
  return channels >= 6 ? 6 : 2
}
