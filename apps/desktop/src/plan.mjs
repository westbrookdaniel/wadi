// Decides how to play a file from what ffprobe found and what this computer can decode.
const TEXT_SUBTITLES = ['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text', 'ttml'];
const DIRECT_AUDIO = ['aac', 'opus', 'flac', 'mp3', 'vorbis'];
const HDR_TRANSFERS = ['smpte2084', 'arib-std-b67'];

const language = code => { try { return new Intl.Locale(String(code).replace('_', '-')).language; } catch { return ''; } };
const says = (stream, flag, pattern) => Boolean(stream.disposition?.[flag]) || pattern.test(stream.tags?.title ?? '');
/** The app names and picks tracks by the same words, in tracks.ts. Any difference makes it open the file twice. */
const audioKind = stream => says(stream, 'comment', /\bcommentary\b/i) ? 'commentary'
  : says(stream, 'visual_impaired', /\b(audio descri\w*|descriptive|described|visually impaired)\b/i) ? 'description' : null;

function pickAudio(tracks, { audio, audioLanguage } = {}) {
  const chosen = tracks.find(track => String(track.index) === audio);
  if (chosen) return chosen;
  // Best first: the viewer's language, then the file's own default, and commentary only as a last resort.
  const score = track => (audioKind(track) ? 0 : 4)
    + (audioLanguage && language(track.tags?.language) === language(audioLanguage) ? 2 : 0) + (track.disposition?.default ? 1 : 0);
  return tracks.reduce((best, track) => !best || score(track) > score(best) ? track : best, undefined);
}

/** Codecs the app's own player decodes. H.264 always; the renderer reports the rest for this computer. */
function playsNatively(video, canPlay) {
  const depth = /10(le|be)?$/.test(video.pix_fmt ?? '') ? '-10' : '';
  if (video.pix_fmt && !/^yuv420p(10le)?$/.test(video.pix_fmt)) return false;
  return video.codec_name === 'h264' && !depth || canPlay.includes(video.codec_name + depth);
}

/** HLS segments here are MPEG-TS, which carries only these two. */
const copies = (video, input) => playsNatively(video, input.canPlay) && !input.forceVideo && ['h264', 'hevc'].includes(video.codec_name);

/** A playlist offers one film in several qualities, in any order. Best is what looks sharpest here, where converting stops at 1080p. */
function pickVideo(videos, input, soundFor) {
  const rank = video => {
    const copied = copies(video, input), width = video.width ?? 0;
    // With conversion off, one that needs it would not play at all.
    const plays = input.conversionEnabled !== false || copied && ['aac', undefined].includes(pickAudio(soundFor(video), input)?.codec_name);
    return [Number(plays), copied ? width : Math.min(width, 1920), Number(copied), -width, Number(video.tags?.variant_bitrate) || 0];
  };
  return videos.map(video => ({ video, rank: rank(video) }))
    .sort((a, b) => b.rank.map((value, at) => value - a.rank[at]).find(Boolean) ?? 0)[0]?.video;
}

/** How bright the brightest part of an HDR film is, as a multiple of ordinary white, if anything says so. */
function peakBrightness(video) {
  const given = name => video?.side_data_list?.map(entry => entry[name]).find(Boolean);
  const [top, bottom = 1] = String(given('max_luminance') ?? '').split('/').map(Number);
  return ((given('max_content') || top / bottom) / 100) || null;
}

/** FFmpeg believes a file that names only some of its colours, though each frame names them all. The brightness is often only there too. */
export const needsFirstFrame = ({ video, hdr, peak }) => Boolean(video) && !video.firstFrame && /1[02](le|be)$/.test(video.pix_fmt ?? '')
  && (hdr ? !peak : !video.color_transfer && Boolean(video.color_space || video.color_primaries));

export function createPlan(data, input, { seekable = true, playlist = false } = {}) {
  const all = data.streams ?? [];
  // Cover art is listed as a video stream.
  const videos = all.filter(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  const ofType = (streams, type) => streams.filter(stream => stream.codec_type === type);
  /** Each quality can have its own copy of the sound. When that could not be opened, another's will do. */
  const beside = video => {
    const programs = (data.programs ?? []).map(program => program.streams.map(stream => stream.index));
    const indexes = programs.filter(indexes => indexes.includes(video.index)).flat();
    const streams = all.filter(stream => indexes.includes(stream.index));
    return ofType(streams, 'audio').length ? streams : all;
  };
  const video = playlist ? pickVideo(videos, input, video => ofType(beside(video), 'audio')) : videos[0];
  const streams = playlist && video ? beside(video) : all;
  const audioTracks = ofType(streams, 'audio');
  const subtitles = ofType(streams, 'subtitle');
  const audio = pickAudio(audioTracks, input);
  const native = !video || playsNatively(video, input.canPlay) && !input.forceVideo;
  const textSubtitles = subtitles.filter(stream => TEXT_SUBTITLES.includes(stream.codec_name));
  const containers = data.format?.format_name?.split(',') ?? [];
  const container = containers.includes('mp4') || containers.includes('webm') && ['vp9', 'av1'].includes(video?.codec_name);
  const direct = native && !input.forceVideo && seekable && !playlist && container && audioTracks.length <= 1 && !textSubtitles.length
    && (!audio || DIRECT_AUDIO.includes(audio.codec_name));
  const copyVideo = Boolean(video) && copies(video, input);
  // Copied audio can only start where copied video does, so converting one converts both.
  const copyAudio = audio?.codec_name === 'aac' && (!video || copyVideo);
  const convertsVideo = Boolean(video) && !copyVideo, convertsAudio = Boolean(audio) && !copyAudio;
  const startTime = Number(data.format?.start_time) || 0, length = Number(data.format?.duration) || 0;
  return {
    video, audio, audioTracks, subtitles, textSubtitles, copyVideo, copyAudio,
    mode: direct ? 'direct' : convertsVideo ? 'video' : convertsAudio ? 'audio' : 'remux',
    needsConversion: !direct && (convertsVideo || convertsAudio && audio.codec_name !== 'aac'),
    hdr: HDR_TRANSFERS.includes(video?.color_transfer),
    peak: peakBrightness(video),
    startTime,
    // A Matroska file that does not count from zero gives the time it ends at as its length.
    duration: containers.includes('matroska') && length > startTime ? length - startTime : length,
    seekable, playlist,
  };
}

function videoArgs(plan, encoder) {
  if (plan.copyVideo) return ['-c:v', 'copy'];
  // 1080p keeps slower computers ahead of playback, and suits these bitrates better than 4K.
  const filters = ["scale=w='trunc(min(1920,iw)/2)*2':h=-2"];
  // Without this, HDR colours look grey and washed out once converted.
  // Files often leave out some of the colour details, and the conversion needs them all.
  // Newer FFmpeg forgets the brightness on the way to the tone mapping, so that is passed on by hand.
  if (plan.hdr) filters.push(`setparams=color_trc=${plan.video.color_transfer}:color_primaries=${plan.video.color_primaries ?? 'bt2020'}:colorspace=${plan.video.color_space ?? 'bt2020nc'}`, 'zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709', `tonemap=hable:desat=0${plan.peak ? `:peak=${plan.peak}` : ''}`, 'zscale=t=bt709:m=bt709:r=tv');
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
    // After a skip in a playlist, sound can begin with packets that do not say when they play. FFmpeg would place them at zero.
    ...(plan.playlist && plan.seekable && plan.audio && position > 0 ? ['-bsf:a', 'noise=drop=eq(pts\\,nopts)'] : []),
    '-i', input];
  // After a skip only the file's own clock says where the keyframe was, and that need not count from zero.
  // Reading from the top, FFmpeg counts from zero itself, and dropping the start of an output resets its clock.
  const skipped = plan.seekable && position > 0;
  if (skipped) args.push('-copyts');
  const subtitleClock = skipped ? ['-output_ts_offset', String(-plan.startTime)] : [];
  const clock = plan.seekable || !position ? subtitleClock : ['-ss', String(position), '-output_ts_offset', String(position)];
  if (plan.video) args.push('-map', `0:${plan.video.index}`, ...videoArgs(plan, encoder));
  if (plan.audio) {
    const count = Math.min(plan.audio.channels || 2, channels);
    args.push('-map', `0:${plan.audio.index}`, ...(plan.copyAudio ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', count > 2 ? '448k' : '192k', '-ac', String(count)]));
  }
  args.push('-sn', '-dn', ...clock, '-max_muxing_queue_size', '2048', '-muxdelay', '0', '-muxpreload', '0', '-f', 'hls', '-hls_time', '4', '-hls_list_size', '24',
    '-method', 'PUT', '-http_persistent', '0', '-hls_segment_filename', output('segment%d.ts'), output('index.m3u8'));
  // Text subtitles inside the file arrive alongside the video, as one growing WebVTT each. They keep any
  // lines from before the position, because dropping those would reset their clock too.
  for (const stream of plan.textSubtitles) args.push('-map', `0:${stream.index}`, ...subtitleClock, '-c:s', 'webvtt', '-flush_packets', '1', '-method', 'PUT', '-f', 'webvtt', output(`subtitle${stream.index}.vtt`));
  return args;
}

/** What each MPEG-TS packet carries, and whether a new frame or block of sound begins there. */
function* payloads(ts) {
  for (let start = 0; start + 188 <= ts.length; start += 188) {
    const at = start + 4 + (ts[start + 3] & 32 ? 1 + ts[start + 4] : 0);
    if (ts[start] !== 0x47 || !(ts[start + 3] & 16) || at >= start + 188) continue;
    const data = ts.subarray(at, start + 188);
    yield { pid: ts.readUInt16BE(start + 1) & 0x1fff, data, begins: Boolean(ts[start + 1] & 64) && data.length >= 14 && data.readUIntBE(0, 3) === 1 };
  }
}

/** The time that players line up with zero: the earliest timestamp in an MPEG-TS segment, which need not be the first. */
export function firstTimestamp(ts) {
  let earliest = Infinity;
  for (const { data, begins } of payloads(ts)) {
    if (!begins || !(data[7] & 128)) continue;
    earliest = Math.min(earliest, ((data[9] >> 1 & 7) * 2 ** 30 + ((data[10] << 7 | data[11] >> 1) * 2 ** 15) + (data[12] << 7 | data[13] >> 1)) / 90000);
  }
  return Number.isFinite(earliest) ? earliest : null;
}

/** Whether H.264 begins with a frame that Chromium agrees to start from. Blu-ray and broadcast video often refers back past its keyframes. */
export function startsCleanly(ts) {
  let video;
  const frame = [];
  for (const { pid, data, begins } of payloads(ts)) {
    if (begins && video === pid) break;
    if (begins && !video && (data[3] & 0xf0) === 0xe0) video = pid;
    if (video === pid) frame.push(data);
  }
  const bytes = Buffer.concat(frame);
  for (let at = bytes.indexOf('\0\0\x01', 6, 'latin1'); at >= 0; at = bytes.indexOf('\0\0\x01', at + 3, 'latin1')) {
    const type = bytes[at + 3] & 31;
    if (type === 1 || type === 5) return type === 5;
  }
  return true;
}

const trackDetails = stream => ({ id: String(stream.index), label: stream.tags?.title ?? stream.tags?.language ?? '', language: stream.tags?.language ?? '' });
// The app shows what sets a track apart only where it is known.
export const describeAudio = plan => plan.audioTracks.map(stream => {
  const track = trackDetails(stream);
  const kind = audioKind(stream);
  return { ...track, label: track.label || `Audio ${track.id}`, ...(stream.channels ? { channels: stream.channels } : {}), ...(kind ? { kind } : {}) };
});
export const describeSubtitles = plan => plan.subtitles.map(stream => ({ ...trackDetails(stream), forced: says(stream, 'forced', /\bforced\b/i), ...(stream.disposition?.hearing_impaired ? { hearing: true } : {}), text: plan.textSubtitles.includes(stream) }));
