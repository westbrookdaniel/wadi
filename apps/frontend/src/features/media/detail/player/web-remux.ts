import type { AudioCodec, AudioEncodingConfig, EncodedPacket, InputAudioTrack, InputVideoTrack, MediaCodec, Output } from 'mediabunny'
import { outputChannels } from './output-channels'
import { readProblem, SourceProblem } from './web-source'

/** How much to have ready, in seconds. Reading stops at the first and starts again at the second, so it comes in few requests. */
const AHEAD = 30, REFILL = 15
const BEHIND = 20
/** Seconds of film whose sound is converted in a second. */
const SOUND_PER_SECOND = 4

declare global {
  interface Window { ManagedMediaSource?: typeof MediaSource }
}
/** iPhones only have the managed kind, which the system may pause or empty. */
const mediaSourceClass = () => typeof MediaSource !== 'undefined' ? MediaSource : typeof window === 'undefined' ? undefined : window.ManagedMediaSource

type AudioPlan = { track: InputAudioTrack; type: string; encode?: AudioEncodingConfig }

export async function videoType(track: InputVideoTrack) {
  const codec = await track.getCodecParameterString()
  // Mediabunny always writes HEVC the way Apple wants it.
  const type = `video/mp4; codecs="${codec?.replace('hev1', 'hvc1')}"`
  return codec && mediaSourceClass()?.isTypeSupported(type) ? type : null
}

/** Copies the sound when the browser takes it, and otherwise converts it if anything here can. */
export async function planAudio(track: InputAudioTrack): Promise<AudioPlan | null> {
  const { canEncodeAudio } = await import('mediabunny')
  const Source = mediaSourceClass()
  const type = (codec: string | null) => `audio/mp4; codecs="${codec}"`
  const [codec, original] = [await track.getCodec(), await track.getCodecParameterString()]
  if (original && Source?.isTypeSupported(type(original))) return { track, type: type(original) }
  // Both decoders are large, so they load for the files that need them.
  if (codec === 'ac3' || codec === 'eac3') (await import('@mediabunny/ac3')).registerAc3Decoder()
  if (codec === 'dts') (await import('@mediabunny/dts')).registerDtsDecoder()
  if (!Source || !codec || !await track.canDecode()) return null
  const [channels, sampleRate] = [Math.min(await track.getNumberOfChannels(), outputChannels()), await track.getSampleRate()]
  for (const numberOfChannels of new Set([channels, Math.min(channels, 2)])) {
    const bitrate = numberOfChannels > 2 ? 448000 : 192000
    for (const [name, parameter] of [['aac', 'mp4a.40.2'], ['opus', 'opus']] satisfies Array<[AudioCodec, string]>) {
      // Opus runs at 48 kHz only.
      const rate = name === 'opus' ? 48000 : Math.min(sampleRate, 48000)
      if (Source.isTypeSupported(type(parameter)) && await canEncodeAudio(name, { numberOfChannels, sampleRate: rate, bitrate })) {
        return { track, type: type(parameter), encode: { codec: name, bitrate, transform: { numberOfChannels, sampleRate: rate } } }
      }
    }
  }
  return null
}

/**
 * Feeds the element an MP4 made here from any file mediabunny can read. The picture is copied as it is.
 * Picture and sound go in separately, so another sound track leaves the picture alone.
 */
export async function repackage({ video, track: pictureTrack, start: fileStart, duration, picture, audio, position, onFailed }: {
  video: HTMLVideoElement
  track: InputVideoTrack | null
  /** The time the file's own clock begins at. */
  start: number
  duration: number
  picture: string | null
  audio: AudioPlan | null
  position: number
  /** Nothing more is coming. What has been loaded still plays. */
  onFailed: (problem: SourceProblem) => void
}) {
  const { AudioSampleSink, AudioSampleSource, EncodedAudioPacketSource, EncodedPacketSink, EncodedVideoPacketSource, Mp4OutputFormat, NullTarget, Output } = await import('mediabunny')
  const Source = mediaSourceClass()
  if (!Source) throw new SourceProblem('This browser cannot decode this type of file.')
  const source = new Source() as MediaSource & { streaming?: boolean }
  let closed = false
  const address = URL.createObjectURL(source)
  // The managed kind only opens for an element that will not hand its video to a TV.
  video.disableRemotePlayback = true
  video.src = address
  await new Promise<void>(resolve => source.addEventListener('sourceopen', () => resolve(), { once: true }))
  URL.revokeObjectURL(address)
  if (Number.isFinite(duration)) source.duration = duration

  const ahead = () => {
    const now = video.currentTime
    for (let i = 0; i < video.buffered.length; i++) if (now >= video.buffered.start(i) - .1 && now <= video.buffered.end(i)) return video.buffered.end(i) - now
    return 0
  }
  /** How far the picture has been read, in the file's own time. The sound follows, or both would pull at different parts of the file. */
  let pictureRead = Infinity
  const lanes: Array<{ done: boolean }> = []

  function createLane(type: string, follows: boolean) {
    const buffer = source.addSourceBuffer(type)
    if (Math.abs(fileStart) > .5) buffer.timestampOffset = -fileStart
    let run = 0, queue = Promise.resolve()
    const lane = { done: false }
    lanes.push(lane)
    /** One change to the buffer at a time. */
    const change = (action: () => void) => {
      const result = queue.then(() => new Promise<void>((resolve, reject) => {
        if (closed || source.readyState === 'closed') { reject(new SourceProblem('Playback closed')); return }
        const settle = (event: Event) => {
          buffer.removeEventListener('updateend', settle); buffer.removeEventListener('error', settle)
          if (event.type === 'error') reject(new SourceProblem('This video could not be decoded in this browser.')); else resolve()
        }
        buffer.addEventListener('updateend', settle); buffer.addEventListener('error', settle)
        try { action(); if (!buffer.updating) settle(new Event('updateend')) }
        catch (error) { buffer.removeEventListener('updateend', settle); buffer.removeEventListener('error', settle); reject(error) }
      }))
      queue = result.catch(() => {})
      return result
    }
    const drop = (end: number) => change(() => { if (end > 0 && buffer.buffered.length && buffer.buffered.start(0) < end) buffer.remove(0, end) })

    /** Replaces what this lane holds with the track from a new position. */
    async function start(track: InputVideoTrack | InputAudioTrack, from: number, encode?: AudioEncodingConfig, nextType = type) {
      const id = ++run, current = () => !closed && id === run
      lane.done = false
      if (!follows) pictureRead = from
      const pause = () => new Promise(resolve => setTimeout(resolve, 100))
      /** Waits while enough is ready. */
      const room = async (time: number) => {
        const early = (limit: number) => time - fileStart > video.currentTime + limit || source.streaming === false && ahead() > REFILL / 2
        await flush()
        if (early(AHEAD)) while (current() && early(REFILL)) await pause()
        while (follows && current() && time > pictureRead + 1) await pause()
      }
      let output: Output | undefined
      const chunks: Uint8Array[] = []
      let writing = Promise.resolve()
      /** Puts in what is made so far. It fails for good once anything does not fit. */
      const flush = () => writing = writing.then(async () => {
        for (let chunk = chunks.shift(); chunk; chunk = chunks.shift()) {
          const data = chunk as Uint8Array<ArrayBuffer>
          await drop(video.currentTime - BEHIND)
          for (;;) {
            if (!current()) return
            try { await change(() => { if (current()) buffer.appendBuffer(data) }); break }
            catch (error) {
              // Full: high bitrates fill it before the time limit does. Wait for playback to use some.
              if (!(error instanceof DOMException && error.name === 'QuotaExceededError')) throw error
              await drop(video.currentTime - 1)
              await pause()
            }
          }
        }
      })
      try {
        await change(() => buffer.remove(0, Infinity))
        if (nextType !== type) { type = nextType; buffer.changeType(type) }
        if (!current()) return
        // Not in step with the reading, because converted sound comes out later than it went in.
        const keep = (data: Uint8Array) => { chunks.push(data.slice()); flush().catch(() => {}) }
        output = new Output({ target: new NullTarget(), format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: .5, onFtyp: keep, onMoov: keep, onMoof: keep, onMdat: keep }) })
        if (encode) {
          const sound = new AudioSampleSource(encode)
          output.addAudioTrack(sound)
          await output.start()
          let paced = { film: from, at: performance.now() }
          for await (const sample of new AudioSampleSink(track as InputAudioTrack).samples(from)) {
            try {
              await room(sample.timestamp)
              // Mediabunny reads as far ahead as the last second went, so a burst would fetch minutes of film for its sound.
              if (sample.timestamp - paced.film > SOUND_PER_SECOND) {
                await new Promise(resolve => setTimeout(resolve, paced.at + 1000 - performance.now()))
                paced = { film: sample.timestamp, at: performance.now() }
              }
              if (!current()) return
              await sound.add(sample)
            } finally { sample.close() }
          }
        } else {
          const codec = await track.getCodec() as MediaCodec, decoderConfig = await track.getDecoderConfig()
          let add: (packet: EncodedPacket, first: boolean) => Promise<void>
          if (track.isVideoTrack()) {
            const target = new EncodedVideoPacketSource(codec as ConstructorParameters<typeof EncodedVideoPacketSource>[0])
            output.addVideoTrack(target)
            add = (packet, first) => target.add(packet, first ? { decoderConfig: decoderConfig as VideoDecoderConfig } : undefined)
          } else {
            const target = new EncodedAudioPacketSource(codec as AudioCodec)
            output.addAudioTrack(target)
            add = (packet, first) => target.add(packet, first ? { decoderConfig: decoderConfig as AudioDecoderConfig } : undefined)
          }
          await output.start()
          const sink = new EncodedPacketSink(track)
          const key = await sink.getKeyPacket(from, { verifyKeyPackets: true }) ?? await sink.getFirstKeyPacket({ verifyKeyPackets: true })
          for (let packet = key; packet; packet = await sink.getNextPacket(packet)) {
            await room(packet.timestamp)
            if (!current()) return
            if (!follows) pictureRead = Math.max(pictureRead, packet.timestamp)
            // Frames shown before the first one need earlier ones that are not here.
            if (packet.timestamp < key!.timestamp) continue
            await add(packet, packet === key)
          }
        }
        if (!current()) return
        await output.finalize()
        await flush()
        if (!current()) return
        if (!follows) pictureRead = Infinity
        lane.done = true
        if (lanes.every(item => item.done) && source.readyState === 'open') await change(() => source.endOfStream())
      } catch (error) {
        if (current()) onFailed(readProblem(error))
      } finally {
        if (output && output.state !== 'finalized') void output.cancel().catch(() => {})
      }
    }
    return { start }
  }

  const pictures = pictureTrack && picture ? createLane(picture, false) : null
  const sounds = audio ? createLane(audio.type, Boolean(pictures)) : null
  let heard = audio
  const listen = (from: number) => { if (heard) void sounds?.start(heard.track, from, heard.encode, heard.type) }
  const go = (seconds: number) => {
    if (pictures && pictureTrack) void pictures.start(pictureTrack, seconds + fileStart)
    // A little early, so the sound never begins after the picture.
    listen(Math.max(fileStart, seconds + fileStart - .2))
    video.currentTime = seconds
  }
  go(position)
  return {
    ahead,
    /** Seconds until the video carries on, when it stands at a short hole and what follows is here already. */
    gap() {
      const now = video.currentTime
      if (ahead() > .1) return 0
      for (let i = 0; i < video.buffered.length; i++) { const next = video.buffered.start(i) - now; if (next > 0) return next < 5 ? next + .01 : 0 }
      return 0
    },
    seek: go,
    setAudio(next: AudioPlan) {
      if (!sounds) return false
      heard = next
      listen(video.currentTime + fileStart)
      return true
    },
    close() { closed = true },
  }
}
