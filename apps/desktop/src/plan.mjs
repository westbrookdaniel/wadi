// Decides how to play a file from what ffprobe found and what this computer can decode.
const TEXT_SUBTITLES = ['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text', 'ttml'];
const DIRECT_AUDIO = ['aac', 'opus', 'flac', 'mp3', 'vorbis'];
const HDR_TRANSFERS = ['smpte2084', 'arib-std-b67'];

const language = code => { try { return new Intl.Locale(String(code).replace('_', '-')).language; } catch { return ''; } };
const isCommentary = track => Boolean(track.disposition?.comment || track.disposition?.visual_impaired) || /commentary|descriptive|audio description/i.test(track.tags?.title ?? '');

export function pickAudio(tracks, { audio, audioLanguage } = {}) {
  const chosen = tracks.find(track => String(track.index) === audio);
  if (chosen) return chosen;
  // Best first: the viewer's language, then the file's own default, and commentary only as a last resort.
  const score = track => (isCommentary(track) ? 0 : 4)
    + (audioLanguage && language(track.tags?.language) === language(audioLanguage) ? 2 : 0) + (track.disposition?.default ? 1 : 0);
  return tracks.reduce((best, track) => !best || score(track) > score(best) ? track : best, undefined);
}

/** Codecs the app's own player decodes. H.264 always; the renderer reports the rest for this computer. */
function playsNatively(video, canPlay) {
  const depth = /10(le|be)?$/.test(video.pix_fmt ?? '') ? '-10' : '';
  if (video.pix_fmt && !/^yuv420p(10le)?$/.test(video.pix_fmt)) return false;
  return video.codec_name === 'h264' && !depth || canPlay.includes(video.codec_name + depth);
}

export function createPlan(data, input, { seekable = true, playlist = false } = {}) {
  const streams = data.streams ?? [];
  // Cover art is listed as a video stream.
  const video = streams.find(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  const audioTracks = streams.filter(stream => stream.codec_type === 'audio');
  const subtitles = streams.filter(stream => stream.codec_type === 'subtitle');
  const audio = pickAudio(audioTracks, input);
  const native = !video || playsNatively(video, input.canPlay) && !input.forceVideo;
  const textSubtitles = subtitles.filter(stream => TEXT_SUBTITLES.includes(stream.codec_name));
  const containers = data.format?.format_name?.split(',') ?? [];
  const container = containers.includes('mp4') || containers.includes('webm') && ['vp9', 'av1'].includes(video?.codec_name);
  const direct = native && !input.forceVideo && seekable && !playlist && container && audioTracks.length <= 1 && !textSubtitles.length
    && (!audio || DIRECT_AUDIO.includes(audio.codec_name));
  // HLS segments here are MPEG-TS, which carries only these two.
  const copyVideo = Boolean(video) && native && ['h264', 'hevc'].includes(video.codec_name);
  // Copied audio can only start where copied video does, so converting one converts both.
  const copyAudio = audio?.codec_name === 'aac' && (!video || copyVideo);
  const convertsVideo = Boolean(video) && !copyVideo, convertsAudio = Boolean(audio) && !copyAudio;
  return {
    video, audio, audioTracks, subtitles, textSubtitles, copyVideo, copyAudio,
    mode: direct ? 'direct' : convertsVideo ? 'video' : convertsAudio ? 'audio' : 'remux',
    needsConversion: !direct && (convertsVideo || convertsAudio && audio.codec_name !== 'aac'),
    hdr: HDR_TRANSFERS.includes(video?.color_transfer),
    startTime: Number(data.format?.start_time) || 0,
    duration: Number(data.format?.duration) || 0,
    seekable,
  };
}

function videoArgs(plan, encoder) {
  // Blu-ray style H.264 can begin at a keyframe that FFmpeg sends without the headers decoders need.
  if (plan.copyVideo) return ['-c:v', 'copy', ...(plan.video.codec_name === 'h264' ? ['-bsf:v', 'h264_mp4toannexb,dump_extra=freq=keyframe'] : [])];
  // 1080p keeps slower computers ahead of playback, and suits these bitrates better than 4K.
  const filters = ["scale=w='trunc(min(1920,iw)/2)*2':h=-2"];
  // Without this, HDR colours look grey and washed out once converted.
  // Files often leave out some of the colour details, and the conversion needs them all.
  if (plan.hdr) filters.push(`setparams=color_trc=${plan.video.color_transfer}:color_primaries=${plan.video.color_primaries ?? 'bt2020'}:colorspace=${plan.video.color_space ?? 'bt2020nc'}`, 'zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709', 'tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv');
  filters.push(encoder === 'h264_vaapi' ? 'format=nv12,hwupload' : 'format=yuv420p');
  return ['-c:v', encoder, '-vf', filters.join(','),
    ...(encoder === 'libx264' ? ['-preset', 'veryfast', '-crf', '21'] : ['-b:v', (plan.video.height ?? 0) > 720 ? '8000k' : '6000k']),
    ...(encoder === 'h264_videotoolbox' ? ['-allow_sw', '1'] : []),
    '-force_key_frames', 'expr:if(isnan(prev_forced_t),1,gte(t,prev_forced_t+4))'];
}

/** FFmpeg arguments for a session. Its timestamps are times in the film, so the first one says where it really starts. */
export function converterArgs(plan, { input, network, output, encoder, position, channels }) {
  const seek = position > 0 ? ['-ss', String(position)] : [];
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    ...(encoder === 'h264_vaapi' && plan.video && !plan.copyVideo ? ['-vaapi_device', process.env.WADI_VAAPI_DEVICE || '/dev/dri/renderD128'] : []),
    ...network,
    // Copied video starts at the keyframe before the position, and its audio must start there too.
    // Without byte ranges there is no skipping ahead: read from the top and drop what comes before.
    ...(plan.seekable ? [...(plan.copyVideo || !plan.video ? ['-noaccurate_seek'] : []), ...seek] : []),
    '-i', input, '-copyts'];
  const skip = plan.seekable || !position ? [] : ['-ss', String(position + plan.startTime)];
  // Files need not count from zero, and dropping the start of the output resets its clock.
  const clock = [...skip, '-output_ts_offset', String(skip.length ? position : -plan.startTime)];
  if (plan.video) args.push('-map', `0:${plan.video.index}`, ...videoArgs(plan, encoder));
  if (plan.audio) {
    const count = Math.min(plan.audio.channels || 2, channels);
    args.push('-map', `0:${plan.audio.index}`, ...(plan.copyAudio ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', count > 2 ? '448k' : '192k', '-ac', String(count)]));
  }
  args.push('-sn', '-dn', ...clock, '-max_muxing_queue_size', '2048', '-muxdelay', '0', '-muxpreload', '0', '-f', 'hls', '-hls_time', '4', '-hls_list_size', '24',
    '-method', 'PUT', '-http_persistent', '0', '-hls_segment_filename', output('segment%d.ts'), output('index.m3u8'));
  // Text subtitles inside the file arrive alongside the video, as one growing WebVTT each.
  for (const stream of plan.textSubtitles) args.push('-map', `0:${stream.index}`, ...clock, '-c:s', 'webvtt', '-flush_packets', '1', '-method', 'PUT', '-f', 'webvtt', output(`subtitle${stream.index}.vtt`));
  return args;
}

/** The time that players line up with zero: the earliest timestamp in an MPEG-TS segment, which need not be the first. */
export function firstTimestamp(ts) {
  let earliest = Infinity;
  const read = at => (ts[at] >> 1 & 7) * 2 ** 30 + ((ts[at + 1] << 7 | ts[at + 2] >> 1) * 2 ** 15) + (ts[at + 3] << 7 | ts[at + 4] >> 1);
  for (let start = 0; start + 188 <= ts.length; start += 188) {
    if (ts[start] !== 0x47 || !(ts[start + 1] & 64)) continue;
    let at = start + 4;
    if (ts[start + 3] & 32) at += 1 + ts[at];
    if (at + 14 > start + 188 || ts.readUIntBE(at, 3) !== 1 || !(ts[at + 7] & 128)) continue;
    earliest = Math.min(earliest, read(at + 9) / 90000);
  }
  return Number.isFinite(earliest) ? earliest : null;
}

const trackDetails = stream => ({ id: String(stream.index), label: stream.tags?.title ?? stream.tags?.language ?? '', language: stream.tags?.language ?? '' });
export const describeAudio = plan => plan.audioTracks.map(stream => { const track = trackDetails(stream); return { ...track, label: track.label || `Audio ${track.id}` }; });
export const describeSubtitles = plan => plan.subtitles.map(stream => ({ ...trackDetails(stream), forced: Boolean(stream.disposition?.forced) || /\bforced\b/i.test(stream.tags?.title ?? ''), text: plan.textSubtitles.includes(stream) }));
