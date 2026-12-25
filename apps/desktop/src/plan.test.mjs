import { test } from 'node:test';
import assert from 'node:assert/strict';
import { converterArgs, createPlan, describeAudio, describeSubtitles, needsFirstFrame } from './plan.mjs';
const video = (codec_name, extra) => ({ index: 0, codec_type: 'video', codec_name, pix_fmt: 'yuv420p', height: 1080, ...extra });
const audio = (codec_name, extra) => ({ index: 1, codec_type: 'audio', codec_name, channels: 6, ...extra });
const plan = (format_name, streams, input = {}, source) => createPlan({ format: { format_name, duration: '60' }, streams }, { canPlay: [], ...input }, source);
const args = (made, options = {}) => converterArgs(made, { input: 'in', network: [], output: file => file, encoder: 'libx264', position: 0, channels: 2, ...options }).join(' ');

test('passes video through whenever this computer can decode it', () => {
  const hdr = video('hevc', { pix_fmt: 'yuv420p10le', color_transfer: 'smpte2084' });
  assert.equal(plan('matroska,webm', [hdr, audio('eac3')], { canPlay: ['hevc-10'] }).mode, 'audio');
  assert.equal(plan('matroska,webm', [hdr, audio('eac3')], { canPlay: ['hevc'] }).mode, 'video');
  assert.equal(plan('matroska,webm', [hdr, audio('eac3')], { canPlay: ['hevc-10'], forceVideo: true }).mode, 'video');
  assert.equal(plan('matroska,webm', [video('h264', { pix_fmt: 'yuv422p' }), audio('aac')]).mode, 'video');
});

test('tone maps HDR from the brightness its film was made for, and looks for that where it may be', () => {
  const film = extra => plan('matroska,webm', [video('hevc', { pix_fmt: 'yuv420p10le', color_transfer: 'smpte2084', ...extra })]);
  const light = { max_content: 4000, max_average: 400 }, master = { max_luminance: '10000000/10000', min_luminance: '1/10000' };
  assert.match(args(film({ side_data_list: [master, light] })), /tonemap=hable:desat=0:peak=40,/);
  assert.match(args(film({ side_data_list: [master, { max_content: 0 }] })), /peak=10,/);
  assert.match(args(film({ side_data_list: [{ side_data_type: 'DOVI configuration record' }] })), /tonemap=hable:desat=0,/);
  assert.equal(needsFirstFrame(film({ side_data_list: [light] })), false);
  assert.equal(needsFirstFrame(film()), true);
  assert.equal(needsFirstFrame(film({ firstFrame: true })), false);
  // Only some of the colours: the rest may be hidden. None at all: there is nothing to find.
  assert.equal(needsFirstFrame(film({ color_transfer: undefined, color_space: 'bt2020nc' })), true);
  assert.equal(needsFirstFrame(film({ color_transfer: undefined })), false);
  assert.equal(needsFirstFrame(plan('matroska,webm', [video('h264', { color_space: 'bt709' })])), false);
});

test('plays a file untouched only when nothing in it would be lost', () => {
  assert.equal(plan('mov,mp4,m4a', [video('h264'), audio('aac')]).mode, 'direct');
  assert.equal(plan('matroska,webm', [video('vp9'), audio('opus')], { canPlay: ['vp9'] }).mode, 'direct');
  assert.equal(plan('mov,mp4,m4a', [video('h264'), audio('aac'), audio('aac', { index: 2 })]).mode, 'remux');
  assert.equal(plan('mov,mp4,m4a', [video('h264'), audio('aac'), { index: 2, codec_type: 'subtitle', codec_name: 'mov_text' }]).mode, 'remux');
  assert.equal(plan('mov,mp4,m4a', [video('h264'), audio('aac')], {}, { seekable: false }).mode, 'remux');
});

test('ignores cover art and copes without video or audio', () => {
  const cover = { index: 3, codec_type: 'video', codec_name: 'mjpeg', disposition: { attached_pic: 1 } };
  assert.equal(plan('mp3', [audio('mp3', { index: 0 }), cover]).video, undefined);
  assert.equal(plan('mov,mp4', [video('h264')]).mode, 'direct');
});

test('scales and tone maps what it has to convert, and keeps surround only when asked', () => {
  const made = plan('matroska', [video('hevc', { height: 2160, pix_fmt: 'yuv420p10le', color_transfer: 'smpte2084' }), audio('dts')]);
  assert.match(args(made), /min\(1920,iw\).*tonemap=hable/);
  assert.match(args(made), /-ac 2/);
  assert.match(args(made, { channels: 6 }), /-b:a 448k -ac 6/);
  assert.doesNotMatch(args(plan('matroska', [video('mpeg4'), audio('mp3')])), /tonemap/);
});

test('plays the best quality a playlist has, with the sound that belongs to it', () => {
  const quality = (index, width, codec, extra) => [video(codec, { index, width, ...extra }), audio('aac', { index: index + 1 })];
  const made = (qualities, input, source = { playlist: 'hls' }) => createPlan({ format: { format_name: 'hls' }, streams: qualities.flat(), programs: qualities.map(streams => ({ streams })) }, { canPlay: [], ...input }, source);
  const list = [quality(0, 640, 'h264'), quality(2, 1920, 'h264'), quality(4, 3840, 'hevc'), quality(6, 1280, 'h264')];
  const picked = (...options) => { const { video, audio, audioTracks, mode } = made(...options); return [video.index, audio.index, audioTracks.length, mode]; };
  assert.deepEqual(picked(list), [2, 3, 1, 'remux']);
  assert.deepEqual(picked(list, { canPlay: ['hevc'] }), [4, 5, 1, 'remux']);
  // Everything is converted to 1080p at most, so 4K would only be more work.
  assert.deepEqual(picked(list, { forceVideo: true }), [2, 3, 1, 'video']);
  assert.equal(made([quality(0, 1280, 'h264'), quality(2, 3840, 'hevc')]).video.index, 2);
  assert.equal(made([quality(0, 1920, 'h264', { tags: { variant_bitrate: '3000000' } }), quality(2, 1920, 'h264', { tags: { variant_bitrate: '8000000' } })]).video.index, 2);
  // With conversion off, only what plays as it is will do, sound included.
  assert.deepEqual(picked([quality(0, 640, 'h264'), quality(2, 1920, 'hevc')], { conversionEnabled: false }), [0, 1, 1, 'remux']);
  const surround = [video('h264', { index: 2, width: 1920 }), audio('eac3', { index: 3 })];
  assert.deepEqual(picked([quality(0, 1920, 'h264'), surround], { conversionEnabled: false }), [0, 1, 1, 'remux']);
  // Its own sound could not be opened.
  assert.deepEqual(picked([quality(0, 640, 'h264'), [video('h264', { index: 2, width: 1920 })]]), [2, 1, 1, 'remux']);
  // Planned again from its own answer, as HDR can be.
  const first = made(list);
  assert.equal(made(list, {}, first).video.index, 2);
  // An ordinary file starts with the video it means.
  assert.equal(made(list, {}, {}).video.index, 0);
});

test('lists picture subtitles without offering them as text', () => {
  const made = plan('matroska', [video('h264'), { index: 4, codec_type: 'subtitle', codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng', title: 'Forced' } }]);
  assert.deepEqual(describeSubtitles(made), [{ id: '4', label: 'Forced', language: 'eng', forced: true, text: false }]);
});

test('says what sets a track apart only where the file does', () => {
  const made = plan('matroska', [video('h264'), audio('aac', { index: 1, channels: 6, tags: { language: 'eng' } }), audio('aac', { index: 2, channels: 2, tags: { language: 'eng', title: 'Commentary with the crew' } }), audio('aac', { index: 3, channels: undefined, disposition: { visual_impaired: 1 } }), { index: 4, codec_type: 'subtitle', codec_name: 'subrip', tags: { language: 'eng' }, disposition: { hearing_impaired: 1 } }]);
  assert.deepEqual(describeAudio(made), [{ id: '1', label: 'eng', language: 'eng', channels: 6 }, { id: '2', label: 'Commentary with the crew', language: 'eng', channels: 2, kind: 'commentary' }, { id: '3', label: 'Audio 3', language: '', kind: 'description' }]);
  assert.equal(describeSubtitles(made)[0].hearing, true);
});

test('never starts with a track it goes on to call a description', () => {
  const described = audio('aac', { index: 1, disposition: { default: 1 }, tags: { language: 'eng', title: 'English (Audio Described)' } });
  const made = plan('matroska', [video('h264'), described, audio('aac', { index: 2, tags: { language: 'eng' } })]);
  assert.equal(describeAudio(made)[0].kind, 'description');
  assert.equal(made.audio.index, 2);
});
