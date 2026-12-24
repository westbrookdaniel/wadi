import type { AudioCodec, AudioEncodingConfig, EncodedPacket, InputAudioTrack, InputVideoTrack, MediaCodec, Output } from 'mediabunny'
import { mixInto, outputChannels } from './output-channels'
import { LEFT, readProblem, SourceProblem } from './web-source'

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

/** Shortest piece to hand over, in seconds. */
const PIECE = .5

type AudioPlan = { track: InputAudioTrack; type: string; encode?: AudioEncodingConfig & { channels: number } }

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
        // Mediabunny holds back five seconds of sound to resample it, so only ask for that when the rate has to change.
        return { track, type: type(parameter), encode: { codec: name, bitrate, channels: numberOfChannels, ...rate !== sampleRate && { transform: { sampleRate: rate } } } }
      }
    }
  }
  return null
}

/**
 * Feeds the element an MP4 made here from any file mediabunny can read. The picture is copied as it is.
 * Picture and sound go in separately, so another sound track leaves the picture alone.
 */
export async function repackage({ video, track: pictureTrack, start: fileStart, duration, picture, audio, position, leave, onFailed }: {
  video: HTMLVideoElement
  track: InputVideoTrack | null
  /** The time the file's own clock begins at. */
  start: number
  duration: number
  picture: string | null
  audio: AudioPlan | null
  position: number
  /** Ends the reads under way. */
  leave: () => void
  /** Nothing more is coming. What has been loaded still plays. */
  onFailed: (problem: SourceProblem) => void
}) {
  const { AudioSample, AudioSampleSink, AudioSampleSource, EncodedAudioPacketSource, EncodedPacketSink, EncodedVideoPacketSource, Mp4OutputFormat, NullTarget, Output } = await import('mediabunny')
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
  /** What to take off the file's times. A picture often begins a few frames in, and that is no reason to move it. */
  const shift = Math.abs(fileStart) > .5 ? fileStart : 0

  /** Where the element is on its way to. With nothing loaded there yet, Safari can call the jump done and stand at the start instead. */
  let aim: number | null = null
  const moved = () => { if (aim !== null && (Math.abs(video.currentTime - aim) < 1 ? !video.seeking : video.currentTime > 0)) aim = null }
  // It does not always tell of the jump it makes in the end, but the clock runs on from there.
  const moves = ['seeking', 'seeked', 'timeupdate']
  for (const event of moves) video.addEventListener(event, moved)
  const here = () => aim ?? video.currentTime
  const ahead = () => {
    const now = here()
    for (let i = 0; i < video.buffered.length; i++) if (now >= video.buffered.start(i) - .1 && now <= video.buffered.end(i)) return video.buffered.end(i) - now
    return 0
  }
  const arrive = () => { if (aim !== null && video.readyState > 0 && !video.seeking && Math.abs(video.currentTime - aim) >= 1 && ahead() > 0) video.currentTime = aim }
  /** How far the picture has been read, in the file's own time. The sound follows, or both would pull at different parts of the file. */
  let pictureRead = Infinity
  const lanes: Array<{ done: boolean; idle: boolean }> = []
  let cutting = true

  function createLane(type: string, follows: boolean) {
    const buffer = source.addSourceBuffer(type)
    if (shift) buffer.timestampOffset = -shift
    let run = 0, queue = Promise.resolve()
    /** Where a picture can begin, in the element's time. Sound can begin anywhere. */
    let keys: number[] | null = null
    const lane = { done: false, idle: false }
    lanes.push(lane)
    /** One change to the buffer at a time. */
    const change = (action: () => void) => {
      const result = queue.then(() => new Promise<void>((resolve, reject) => {
        if (closed || source.readyState === 'closed') { reject(new SourceProblem('Playback closed')); return }
        const heard = new AbortController(), { signal } = heard
        const settle = (error?: unknown) => { heard.abort(); if (error) reject(error); else resolve() }
        buffer.addEventListener('updateend', () => settle(), { signal })
        buffer.addEventListener('error', () => settle(new SourceProblem('This video could not be decoded in this browser.')), { signal })
        // An element that is given something else says no more about this.
        source.addEventListener('sourceclose', () => settle(new SourceProblem('Playback closed')), { signal })
        try { action(); if (!buffer.updating) settle() } catch (error) { settle(error) }
      }))
      queue = result.catch(() => {})
      return result
    }
    /** Frees what lies before a time. Browsers go on to the next keyframe, so end at one, or the picture on screen goes too. */
    const drop = (before: number) => change(() => {
      const end = keys ? (keys.findLast(key => key <= before) ?? 0) - .01 : before
      if (end <= 0 || !buffer.buffered.length || buffer.buffered.start(0) >= end) return
      keys = keys && keys.filter(key => key > end)
      buffer.remove(0, end)
    })

    /** Replaces what this lane holds with the track from a new position. */
    async function start(track: InputVideoTrack | InputAudioTrack, from: number, encode?: AudioPlan['encode'], nextType = type) {
      const id = ++run, current = () => !closed && id === run
      lane.done = false; lane.idle = false
      if (!follows) pictureRead = from
      const pause = async () => { lane.idle = true; await new Promise(resolve => setTimeout(resolve, 100)); if (id === run) lane.idle = false }
      /** Waits while enough is ready. */
      const room = async (time: number) => {
        const early = (limit: number) => time - shift > here() + limit || source.streaming === false && ahead() > REFILL / 2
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
          await drop(here() - BEHIND)
          for (;;) {
            if (!current()) return
            try { await change(() => { if (current()) buffer.appendBuffer(data) }); arrive(); break }
            catch (error) {
              // Full: high bitrates fill it before the time limit does. Wait for playback to use some.
              if (!(error instanceof Error && error.name === 'QuotaExceededError')) throw error
              await drop(here() - 1)
              await pause()
            }
          }
        }
      })
      try {
        await change(() => buffer.remove(0, Infinity))
        // The run before may have left half a piece, and the browser would take what follows for the rest of it.
        await change(() => buffer.abort())
        keys = track.isVideoTrack() ? [] : null
        if (nextType !== type) { type = nextType; buffer.changeType(type) }
        if (!current()) return
        // Not in step with the reading, because converted sound comes out later than it went in.
        const keep = (data: Uint8Array) => { chunks.push(data.slice()); flush().catch(() => {}) }
        output = new Output({ target: new NullTarget(), format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: PIECE, onFtyp: keep, onMoov: keep, onMoof: keep, onMdat: keep }) })
        if (encode) {
          const { channels, ...config } = encode, sound = new AudioSampleSource(config)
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
              const { numberOfChannels, numberOfFrames, sampleRate, timestamp } = sample
              if (numberOfChannels === channels) { await sound.add(sample); continue }
              const planes = Array.from({ length: numberOfChannels }, (_, planeIndex) => { const plane = new Float32Array(numberOfFrames); sample.copyTo(plane, { planeIndex, format: 'f32-planar' }); return plane })
              const mixed = new AudioSample({ data: mixInto(planes, channels), format: 'f32', numberOfChannels: channels, sampleRate, timestamp })
              try { await sound.add(mixed) } finally { mixed.close() }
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
          const cut = keys && cutting ? cutter(output, from) : null
          for (let packet = key; packet; packet = await sink.getNextPacket(packet)) {
            await room(packet.timestamp)
            if (!current()) return
            if (!follows) pictureRead = Math.max(pictureRead, packet.timestamp)
            // Frames shown before the first one need earlier ones that are not here.
            if (packet.timestamp < key!.timestamp) continue
            if (packet.type === 'key') keys?.push(packet.timestamp - shift)
            if (cut && !await cut(packet)) {
              // The times in this file are not what they seem, so go by keyframes alone from here.
              cutting = false
              void start(track, Math.max(from, here() + shift), encode, nextType)
              return
            }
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
        if (!current()) return
        // It had joined a read for the place that was just left.
        if (error === LEFT) void start(track, from, encode, nextType)
        else onFailed(readProblem(error))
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
    aim = seconds
    if (pictures && pictureTrack) void pictures.start(pictureTrack, seconds + shift)
    // A little early, so the sound never begins after the picture.
    listen(Math.max(fileStart, seconds + shift - .2))
    video.currentTime = seconds
  }
  go(position)
  return {
    ahead,
    /** Where the video carries on, when it stands at a short hole and what follows is here already. Otherwise 0. */
    resumesAt() {
      const now = here()
      if (ahead() > .1) return 0
      for (let i = 0; i < video.buffered.length; i++) { const next = video.buffered.start(i); if (next > now) return next - now < 5 ? next + .01 : 0 }
      return 0
    },
    /** Nothing is on its way for the place where the video stands. Browsers may empty a buffer by themselves, iPhones above all. */
    stuck: () => video.readyState < 3 && !video.ended && video.currentTime < video.duration - 1 && ahead() < .1 && lanes.every(lane => lane.done || lane.idle),
    seek: (seconds: number) => { leave(); go(seconds) },
    setAudio(next: AudioPlan) {
      if (!sounds) return false
      heard = next
      listen(here() + shift)
      return true
    },
    close() { closed = true; for (const event of moves) video.removeEventListener(event, moved) },
  }
}

/**
 * Mediabunny ends a piece at a keyframe only, and those can be ten seconds or more apart. Nothing would be on screen until all of that had come.
 * This also ends one wherever every frame so far is shown before every frame to come. The first goes past the place to play from, because Safari may
 * never get to a place that comes in later. Answers false when a frame turns out to belong to an earlier piece.
 */
function cutter(output: Output, from: number) {
  const { _muxer: muxer } = output as unknown as { _muxer?: { forceFragmentFinalization?: () => Promise<void> } }
  let start = 0, end = -Infinity, length = 0, ended = -Infinity
  return async ({ type, timestamp, duration }: EncodedPacket) => {
    const slack = duration / 2
    if (timestamp < ended - slack) return false
    if (end === -Infinity) start = end = timestamp
    // Without a missing frame, the frames together last as long as the time they cover.
    if (muxer?.forceFragmentFinalization && duration > 0 && end - Math.max(start, from) >= PIECE && timestamp >= end - slack && length >= end - start - slack) {
      await muxer.forceFragmentFinalization()
      start = ended = end; length = 0
    }
    // A gap in the film ends at a keyframe at the latest. Frames that follow one but are shown before it do not count.
    if (type === 'key' && timestamp > end) { start = end = timestamp; length = 0 }
    end = Math.max(end, timestamp + duration)
    if (timestamp >= start - slack) length += duration
    return true
  }
}
