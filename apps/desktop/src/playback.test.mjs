// Whole sessions against a provider that misbehaves the way real ones do.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createMediaService } from './media.mjs';
import { createProvider } from '../test-support/provider.mjs';
const run = promisify(execFile), sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const binaries = join(dirname(fileURLToPath(import.meta.url)), '../assets');
const exe = process.platform === 'win32' ? '.exe' : '';
// Most of a session is waiting, so a few run side by side.
describe('playback sessions', { concurrency: 4 }, () => {
let directory;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'wadi-playback-test-'));
  const srt = join(directory, 'lines.srt'), film = join(directory, 'film.mkv');
  await writeFile(srt, Array.from({ length: 60 }, (_, i) => `${i + 1}\n00:00:${String(i).padStart(2, '0')},000 --> 00:00:${String(i).padStart(2, '0')},900\nLine ${i}\n`).join('\n'));
  // Keyframes ten seconds apart, as many real files have, and commentary listed first.
  await run(join(binaries, 'ffmpeg' + exe), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=10:duration=60,noise=alls=60:allf=t', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=60', '-i', srt,
    '-map', '0:v', '-map', '1:a', '-map', '1:a', '-map', '1:a', '-map', '2:s', '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '1600k', '-g', '100', '-keyint_min', '100', '-sc_threshold', '0', '-c:a', 'aac', '-c:s', 'srt',
    '-metadata:s:a:0', 'language=eng', '-metadata:s:a:0', 'title=Director commentary', '-metadata:s:a:1', 'language=jpn', '-disposition:a:1', 'default', '-metadata:s:a:2', 'language=eng', '-metadata:s:s:0', 'language=eng', film]);
  assert.ok((await stat(film)).size > 1e7, 'the film is long enough to interrupt');
  await make('small.mkv', ...clip(60), '-c:v', 'libx264', '-g', '20', '-c:a', 'aac');
});
after(async () => { await rm(directory, { recursive: true, force: true }); });

const make = (name, ...args) => run(join(binaries, 'ffmpeg' + exe), ['-v', 'error', '-y', ...args, join(directory, name)]);
const clip = (seconds, sound = seconds) => ['-f', 'lavfi', '-i', `testsrc2=size=64x64:rate=10:duration=${seconds}`, '-f', 'lavfi', '-i', `sine=duration=${sound}`, '-pix_fmt', 'yuv420p'];
/** Serves one generated file in place of the film. */
const serving = (name, options = {}) => ({ answer: async (req, res) => {
  const body = typeof name === 'string' ? await readFile(join(directory, name)) : name();
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? ''), first = range ? Number(range[1]) : 0, end = range?.[2] ? Number(range[2]) + 1 : body.length;
  if (options.wholeOnly) { res.writeHead(200, { 'Content-Length': body.length }).end(body); return; }
  const whole = !range || options.wholeFromStart && !first;
  if (first >= body.length) { res.writeHead(416).end(); return; }
  res.writeHead(whole ? 200 : 206, { 'Content-Type': options.type ?? 'video/x-matroska', 'Accept-Ranges': 'bytes', 'Content-Length': end - first, ...(whole ? {} : { 'Content-Range': `bytes ${first}-${end - 1}/${body.length}` }) }).end(body.subarray(first, end));
} });

/** Runs one session with its own rules, as if that were the only link the provider has. */
async function session(rules, input, check, options = {}) {
  const files = { film: join(directory, 'film.mkv') }, host = await createProvider(files);
  host.rules.film = rules;
  const cache = await mkdtemp(join(directory, 'cache-'));
  const service = await createMediaService({ directory: cache, binaries, stallMs: 1000, ...options });
  const id = randomUUID();
  try {
    await check({ service, host, id, cache, start: extra => service.command('start', { id, url: host.url('film'), ...input, ...extra }) });
  } finally { await service.close(); await host.close(); }
}
/** Plays as a renderer would, as fast as it can, and returns the length received or the reported error. */
async function watch(service, opened) {
  let seen = new Map();
  for (let position = opened.offset, started = Date.now(); Date.now() - started < 25000;) {
    const text = await (await fetch(opened.url)).text();
    const sequence = Number(text.match(/MEDIA-SEQUENCE:(\d+)/)?.[1] ?? 0);
    seen = new Map([...(sequence ? seen : []), ...[...text.matchAll(/#EXTINF:([\d.]+)/g)].map((match, i) => [sequence + i, Number(match[1])])]);
    const length = [...seen.values()].reduce((sum, value) => sum + value, 0);
    position = opened.offset + length;
    const report = await service.command('progress', { id: opened.id, position });
    if (report.error) return { length, ...report };
    if (text.includes('#EXT-X-ENDLIST')) return { length };
    await sleep(50);
  }
  throw new Error('The session never ended');
}

for (const name of ['drops', 'stalls'])
  test(`a connection that ${name} mid-film carries on to the real end`, { timeout: 30000 }, () => session(name === 'drops' ? { dropAt: 8e6, dropTimes: 2 } : { stallAt: 8e6 }, {}, async ({ service, start, host }) => {
    const { length, error } = await watch(service, await start());
    assert.equal(error, undefined);
    assert.ok(length > 59, `got ${length}s`);
    // Bytes still on their way when a connection drops are lost, so it may pick up a little before that.
    const starts = host.requests.map(request => Number(/^bytes=(\d+)-/.exec(request.range)?.[1]));
    const resumed = starts.filter(start => start > 0);
    assert.ok(resumed.length && resumed.every(start => start <= 8e6), `resumed where it left off, not at ${starts}`);
    // Once to look at the film and once to play it. FFmpeg hides a third by finding its own place again.
    assert.equal(starts.length - resumed.length, 2, `never started over: ${starts}`);
  }));

test('a connection that never comes back is reported, not treated as the end of the film', { timeout: 40000 }, () => session({ dropAt: 8e6, dropTimes: 1e9 }, {}, async ({ service, start }) => {
  const result = await watch(service, await start());
  assert.equal(result.error, 'The network connection to the provider failed.');
  assert.ok(result.length < 40);
}));

test('a video that cannot be copied as it is gets converted, if conversion is on', { timeout: 40000 }, async () => {
  // AVI does not store the times that copied H.264 needs.
  const avi = join(directory, 'old.avi');
  await run(join(binaries, 'ffmpeg' + exe), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=10:duration=12', '-c:v', 'libx264', '-bf', '3', '-pix_fmt', 'yuv420p', avi]);
  const host = await createProvider({ avi }), service = await createMediaService({ directory: await mkdtemp(join(directory, 'cache-')), binaries });
  const start = extra => service.command('start', { id: randomUUID(), url: host.url('avi'), position: 5, ...extra });
  try {
    await assert.rejects(start({ conversionEnabled: false }), /Enable conversion/);
    const opened = await start();
    assert.equal(opened.mode, 'video');
    assert.equal(opened.position, 5);
    assert.equal((await watch(service, opened)).error, undefined);
  } finally { await service.close(); await host.close(); }
});

test('a subtitle link that fails answers as its provider did, and can be tried again', () => session({ status: 503 }, {}, async ({ service, host }) => {
  const load = async () => {
    const response = await fetch(await service.command('resource', { url: host.url('film'), headers: {} }));
    assert.equal(response.headers.get('access-control-allow-origin'), 'wadi://app');
    return response.status;
  };
  assert.equal(await load(), 503);
  delete host.rules.film;
  assert.equal(await load(), 200);
}));

test('a start stopped at any moment never runs on', { timeout: 40000 }, () => session({}, {}, async ({ service, host, cache }) => {
  const start = id => service.command('start', { id, url: host.url('film'), position: 0 });
  await start(randomUUID());
  for (let wait = 0; wait < 60; wait += 4) {
    let ready = false;
    const id = randomUUID(), opening = start(id).then(() => { ready = true; return 'started'; }, () => 'cancelled');
    await sleep(wait);
    if (ready) break;
    const stopped = service.command('stop', id);
    assert.equal(await opening, 'cancelled', `stopped after ${wait} ms`);
    await stopped;
  }
  await start(randomUUID());
  assert.equal((await readdir(cache)).length, 1, 'nothing left behind');
}));

test('a link that expires mid-film says so without repeating it', { timeout: 30000 }, () => session({ dropAt: 8e6, afterDrop: { status: 410 } }, {}, async ({ service, start }) => {
  assert.equal((await watch(service, await start())).error, 'The link has expired (HTTP 410).');
}));

test('a web page in place of a video is named as one', () => session({ html: true }, {}, ({ start }) => assert.rejects(start(), { message: 'The provider sent a web page instead of a video.' })));

test('starting between keyframes reports where the picture really begins', () => session({}, { position: 27 }, async ({ start }) => {
  const opened = await start();
  assert.ok(Math.abs(opened.offset - 20) < .2, `began at ${opened.offset}`);
  assert.equal(opened.position, 27);
}));

test('a host without byte ranges still starts at the requested position', { timeout: 30000 }, () => session({ noRange: true }, { position: 30 }, async ({ service, start }) => {
  const opened = await start(), { length } = await watch(service, opened);
  assert.ok(Math.abs(opened.offset - 30) < .5 && Math.abs(length - 30) < 1, `${length}s from ${opened.offset}`);
}));

test('audio follows the viewer, then the file, and never lands on commentary', () => session({}, {}, async ({ start }) => {
  assert.equal((await start()).selectedAudioTrackId, '2');
  assert.equal((await start({ id: randomUUID(), audioLanguage: 'en' })).selectedAudioTrackId, '3');
  assert.equal((await start({ id: randomUUID(), audio: '1' })).selectedAudioTrackId, '1');
}));

test('subtitles inside the file arrive with their original times', () => session({}, { position: 25 }, async ({ start }) => {
  const { subtitles } = await start();
  assert.deepEqual(subtitles.map(({ language, forced, text }) => ({ language, forced, text })), [{ language: 'eng', forced: false, text: true }]);
  let text = '';
  for (let i = 0; i < 40 && !text.includes('Line 27'); i++) { await sleep(50); text = await (await fetch(subtitles[0].url)).text(); }
  assert.match(text, /00:27\.0\d\d --> 00:27\.9\d\d[^\n]*\nLine 27/);
}));

test('a hardware encoder that is not there falls back without failing', { timeout: 30000 }, async () => {
  const previous = process.env.WADI_VIDEO_ENCODER;
  process.env.WADI_VIDEO_ENCODER = process.platform === 'darwin' ? 'h264_nvenc' : 'h264_videotoolbox';
  try {
    await session({}, { forceVideo: true }, async ({ service, id, start }) => {
      assert.equal((await start()).mode, 'video');
      assert.equal((await service.command('status', id)).encoder, 'libx264');
    });
  } finally { if (previous === undefined) delete process.env.WADI_VIDEO_ENCODER; else process.env.WADI_VIDEO_ENCODER = previous; }
});

test('a session nobody asks about ends, and says it can be started again', () => session({}, {}, async ({ service, id, start, cache }) => {
  await start();
  await sleep(700);
  assert.deepEqual(await service.command('progress', { id, position: 0 }), { error: 'Playback session ended', retry: true });
  assert.deepEqual(await readdir(cache), []);
}, { heartbeatMs: 100 }));

test('a full cache slows the converter down instead of ending playback', { timeout: 30000 }, () => session({}, {}, async ({ service, start }) => {
  const { length, error } = await watch(service, await start());
  assert.equal(error, undefined);
  assert.ok(length > 59);
}, { cacheBytes: 1e6 }));

test('subtitles inside the file keep their times on a host without byte ranges', { timeout: 30000 }, () => session({ noRange: true }, { position: 30 }, async ({ start }) => {
  const { subtitles } = await start();
  let text = '';
  for (let i = 0; i < 60 && !text.includes('Line 32'); i++) { await sleep(50); text = await (await fetch(subtitles[0].url)).text(); }
  assert.match(text, /00:32\.0\d\d --> 00:32\.9\d\d[^\n]*\nLine 32/);
}));

test('picture, subtitles and length agree when the file does not count from zero', { timeout: 30000 }, async () => {
  await make('late.mkv', '-i', join(directory, 'film.mkv'), '-map', '0', '-c', 'copy', '-output_ts_offset', '100');
  for (const wholeOnly of [false, true]) await session(serving('late.mkv', { wholeOnly }), { position: 31 }, async ({ service, start }) => {
    const opened = await start();
    assert.equal(Math.round(opened.duration), 60);
    assert.ok(opened.offset > 29.8 && opened.offset < 31.2, `began at ${opened.offset}`);
    const { error, length } = await watch(service, opened);
    assert.equal(error, undefined);
    // Without ranges, copied pictures begin at the next keyframe instead of the one before.
    if (!wholeOnly) assert.ok(Math.abs(opened.offset + length - 60) < .5, `ended at ${opened.offset + length}`);
    assert.match(await (await fetch(opened.subtitles[0].url)).text(), /00:32\.0\d\d --> 00:32\.9\d\d[^\n]*\nLine 32/);
  });
});

test('a recording whose clock starts over still counts from the beginning', { timeout: 30000 }, async () => {
  await make('recording.ts', '-i', join(directory, 'small.mkv'), '-c', 'copy', '-output_ts_offset', '95410');
  await session(serving('recording.ts', { type: 'video/mp2t' }), {}, async ({ start }) => {
    const { offset } = await start();
    assert.ok(offset < .2, `began at ${offset}`);
  });
});

test('starting in the very last moment still finds a picture', { timeout: 30000 }, async () => {
  await make('uneven.mkv', ...clip(18, 20), '-c:v', 'libx264', '-c:a', 'aac');
  for (const position of [19.5, 25]) await session(serving('uneven.mkv'), { position, forceVideo: true }, async ({ start }) => {
    const { offset, position: begin } = await start();
    assert.ok(begin > 16 && begin < 20 && offset < begin, `began at ${begin}`);
  });
});

test('a session that has to begin long before the position still starts, without its lead-in', { timeout: 30000 }, async () => {
  // Only the first and last keyframes stay listed in the index.
  const film = await readFile(join(directory, 'small.mkv'));
  const cues = film.lastIndexOf(Buffer.from([0x1c, 0x53, 0xbb, 0x6b])), points = [];
  for (let at = film.indexOf(0xbb, cues + 4); at > 0; at = film.indexOf(Buffer.from([0xbb]), at + 1)) if (film[at + 2] === 0xb3) points.push(at);
  for (const at of points.slice(1, -1)) film[at] = 0xec;
  await session(serving(() => film), { position: 54 }, async ({ service, start }) => {
    const opened = await start(), text = await (await fetch(opened.url)).text();
    assert.equal(opened.position, 54);
    assert.ok(opened.offset >= 20 && opened.offset <= 54, `began at ${opened.offset}`);
    assert.doesNotMatch(text, /segment0\.ts/);
    const { length } = await watch(service, opened);
    assert.ok(Math.abs(opened.offset + length - 60) < .5, `ended at ${opened.offset + length}`);
  });
});

test('video that refers back past its keyframes is converted, because Chromium cannot start from them', { timeout: 30000 }, async () => {
  await make('open.mkv', ...clip(20), '-c:v', 'libx264', '-x264-params', 'open-gop=1:keyint=50:min-keyint=50:bframes=3:b-adapt=0:scenecut=0', '-c:a', 'aac');
  await session(serving('open.mkv'), { position: 12 }, async ({ service, start }) => {
    const opened = await start();
    assert.equal(opened.mode, 'video');
    assert.equal((await watch(service, opened)).error, undefined);
  });
  // The first frame is always a clean one, so from the beginning this shows only once playback is under way.
  await session(serving('open.mkv'), {}, async ({ service, start }) => {
    const opened = await start();
    if (opened.mode === 'remux') {
      assert.deepEqual((({ error, retry }) => ({ error, retry }))(await watch(service, opened)), { error: 'This video could not be read or converted.', retry: true });
      assert.equal((await start({ id: randomUUID() })).mode, 'video');
    } else assert.equal(opened.mode, 'video');
  });
  await session(serving('open.mkv'), { position: 12, conversionEnabled: false }, async ({ start }) => assert.rejects(start(), /Enable conversion/));
});

test('HDR converts to ordinary colours even when the file leaves out some colour details', { timeout: 30000 }, async () => {
  const colours = async address => JSON.parse((await run(join(binaries, 'ffprobe' + exe), ['-v', 'error', '-select_streams', 'v', '-show_streams', '-of', 'json', address])).stdout).streams[0].color_transfer;
  // The second one names its HDR only inside the video, and the file around it says just enough to hide that.
  for (const [name, inside, around] of [['hdr.mkv', 'transfer=smpte2084', []], ['hidden-hdr.mkv', 'transfer=smpte2084:colorprim=bt2020:colormatrix=bt2020nc', ['-colorspace', 'bt2020nc']]]) {
    await make(name, '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10:duration=2', '-pix_fmt', 'yuv420p10le', '-c:v', 'libx265', '-x265-params', `log-level=none:${inside}`, ...around);
    assert.equal(await colours(join(directory, name)), around.length ? undefined : 'smpte2084');
    await session(serving(name), {}, async ({ start }) => {
      const opened = await start(), segment = (await (await fetch(opened.url)).text()).match(/segment\d+\.ts/)[0];
      assert.equal(opened.mode, 'video');
      assert.equal(await colours(new URL(segment, opened.url).href), 'bt709');
    });
  }
});

test('a host that sends everything for "from the start" can still be skipped through', () => session(serving('small.mkv', { wholeFromStart: true }), { position: 41 }, async ({ start }) => {
  const { offset } = await start();
  assert.ok(offset > 38 && offset <= 41, `began at ${offset}`);
}));

test('playlists and videos are known by what they hold, not what the host calls them', { timeout: 30000 }, async () => {
  await make('list.m3u8', '-i', join(directory, 'small.mkv'), '-c', 'copy', '-f', 'hls', '-hls_time', '10', '-hls_list_size', '0');
  await session({ answer: async (req, res) => res.writeHead(200, { 'Content-Type': 'text/plain' }).end((await readFile(join(directory, 'list.m3u8'), 'utf8')).replace(/^list/gm, 'part-list')) }, {}, async ({ host, start }) => {
    for (let i = 0; i < 6; i++) host.rules[`part-list${i}.ts`] = serving(`list${i}.ts`, { type: 'video/mp2t' });
    assert.equal(Math.round((await start()).duration), 60);
  });
  // Hosts also hide the parts of a playlist behind other names, or none, whether or not they say it is a playlist.
  for (const [ending, type] of [['.jpg', 'text/plain'], ['', 'application/vnd.apple.mpegurl']]) await session({ answer: async (req, res) => res.writeHead(200, { 'Content-Type': type }).end((await readFile(join(directory, 'list.m3u8'), 'utf8')).replace(/^list(\d+)\.ts/gm, `part$1${ending}`)) }, {}, async ({ host, service, start }) => {
    for (let i = 0; i < 6; i++) host.rules[`part${i}${ending}`] = serving(`list${i}.ts`, { type: 'video/mp2t' });
    const { error, length } = await watch(service, await start());
    assert.equal(error, undefined);
    assert.ok(length > 59, `got ${length}s`);
  });
  await session(serving('small.mkv', { type: 'text/html' }), {}, async ({ start }) => assert.equal((await start()).mode, 'remux'));
});

test('a playlist that lists its worst quality first still plays its best', { timeout: 30000 }, async () => {
  const widths = [64, 320, 160];
  for (const width of widths) await make(`q${width}.m3u8`, '-i', join(directory, 'small.mkv'), '-vf', `scale=${width}:-2`, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '20', '-c:a', 'copy', '-f', 'hls', '-hls_time', '10', '-hls_list_size', '0');
  const text = ['#EXTM3U', ...widths.flatMap(width => [`#EXT-X-STREAM-INF:BANDWIDTH=${width * 5000},RESOLUTION=${width}x${width}`, `q${width}.m3u8`])].join('\n');
  await session({ answer: async (req, res) => res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }).end(text) }, {}, async ({ host, start }) => {
    for (const width of widths) {
      host.rules[`q${width}.m3u8`] = serving(`q${width}.m3u8`, { type: 'application/vnd.apple.mpegurl' });
      for (let i = 0; i < 6; i++) host.rules[`q${width}${i}.ts`] = serving(`q${width}${i}.ts`, { type: 'video/mp2t' });
    }
    const opened = await start();
    const { stdout } = await run(join(binaries, 'ffprobe' + exe), ['-v', 'error', '-show_entries', 'stream=width', '-select_streams', 'v', '-of', 'csv=p=0', opened.url]);
    assert.equal(parseInt(stdout), 320);
    assert.equal(opened.audioTracks.length, 1);
  });
});

test('skipping ahead in a playlist lands in the right place, however its qualities are cut up', { timeout: 30000 }, async () => {
  for (const [width, seconds] of [[64, 12], [320, 9]]) await make(`cut${width}.m3u8`, ...clip(60), '-vf', `scale=${width}:-2`, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-sc_threshold', '0', '-c:a', 'aac', '-f', 'hls', '-hls_time', String(seconds), '-hls_list_size', '0');
  await writeFile(join(directory, 'cut.m3u8'), ['#EXTM3U', ...[64, 320].flatMap(width => [`#EXT-X-STREAM-INF:BANDWIDTH=${width * 5000},RESOLUTION=${width}x${width}`, `cut${width}.m3u8`])].join('\n'));
  await session(serving('cut.m3u8', { type: 'application/vnd.apple.mpegurl' }), { position: 29 }, async ({ host, start }) => {
    for (const name of await readdir(directory)) if (/^cut\d/.test(name)) host.rules[name] = serving(name, { type: name.endsWith('.ts') ? 'video/mp2t' : 'application/vnd.apple.mpegurl' });
    const { offset, position } = await start();
    assert.equal(position, 29);
    assert.ok(offset > 17 && offset <= 29, `began at ${offset}`);
  });
});

test('a notice clip is looked at again once the video replaces it', { timeout: 30000 }, async () => {
  await make('notice.mkv', ...clip(6), '-c:v', 'libx264', '-c:a', 'aac');
  await session(serving('notice.mkv'), {}, async ({ host, start }) => {
    assert.equal(Math.round((await start()).duration), 6);
    host.rules.film = serving('small.mkv');
    assert.equal(Math.round((await start({ id: randomUUID() })).duration), 60);
  });
});

test('a converter that dies while playback is paused is noticed', { timeout: 30000, skip: process.platform === 'win32' }, () => session({}, {}, async ({ service, cache, start }) => {
  const opened = await start();
  await sleep(500);
  await run('pkill', ['-9', '-f', `${binaries}/ffmpeg .*${opened.id}`]);
  const { length, ...report } = await watch(service, opened);
  assert.deepEqual(report, { error: 'This video could not be read or converted.', retry: true });
  assert.ok(length < 60);
  assert.equal((await readdir(cache)).length, 1);
}));

test('a reloaded window cancels what it was still opening', { timeout: 10000 }, () => session({ stallAt: 1000 }, {}, async ({ service, host, start }) => {
  const opening = assert.rejects(start(), { message: 'Playback cancelled' }), waiting = assert.rejects(start({ id: randomUUID() }), { message: 'Playback cancelled' });
  while (!host.requests.length) await sleep(5);
  const at = Date.now();
  await service.stopAll();
  await Promise.all([opening, waiting]);
  assert.ok(Date.now() - at < 700, 'without waiting for the provider');
}));

test('a slow start is not mistaken for a player that went away', { timeout: 30000 }, () => session({ noRange: true, rate: 1.2e7 }, { position: 50 }, async ({ service, id, start }) => {
  await start();
  assert.deepEqual(await service.command('progress', { id, position: 50 }), { error: null });
}, { heartbeatMs: 60 }));

test('stopAll leaves nothing behind for a crashed window', () => session({}, {}, async ({ service, start, cache }) => {
  const opened = await start();
  await service.stopAll();
  assert.equal((await fetch(opened.url)).status, 404);
  assert.deepEqual(await readdir(cache), []);
}));
});
