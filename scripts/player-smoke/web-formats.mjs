// Plays generated clips through the built web player in real, headless browsers: which formats play, and what happens when the connection does not.
// node scripts/player-smoke/web-formats.mjs <web-bundle> <clips> [chromium|webkit] [name filter]
import { chromium, webkit, expect } from '@playwright/test';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startMediaServer } from './media-server.mjs';

const [bundleArgument, clipsArgument, browserName = 'chromium', filter = ''] = process.argv.slice(2);
if (!clipsArgument) throw new Error('Usage: node scripts/player-smoke/web-formats.mjs <web-bundle> <clips> [chromium|webkit] [name filter]');
const bundle = resolve(bundleArgument), clips = resolve(clipsArgument), isChromium = browserName === 'chromium';
const { createFixtureServer } = await import(pathToFileURL(join(bundle, 'server.mjs')));
const browser = await (isChromium
  // The full browser rather than the headless shell, which lacks the system's own decoders.
  ? chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }), args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] })
  : webkit.launch());

/** Opens the player on one clip, the way a chosen source would. Loopback without a limit would have a whole clip in memory before anything could go wrong. */
async function open(options, file, { position = 0, alternatives = false, name = 'Synthetic', context: contextOptions = {}, init, language, bytesPerSecond = 10 * 2 ** 20 } = {}) {
  const media = await startMediaServer(clips);
  media.state.bytesPerSecond = bytesPerSecond;
  const fixture = createFixtureServer(bundle);
  // The fixture page only trusts itself, and a provider is always another site.
  fixture.prependListener('request', (_req, res) => { const set = res.setHeader.bind(res); res.setHeader = (name, value) => name === 'Content-Security-Policy' ? res : set(name, value); });
  await new Promise(done => fixture.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${fixture.address().port}`;
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...contextOptions });
  if (init) await context.addInitScript(init);
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(15000);
  // Safari reports every refused request as an error of the page.
  page.on('pageerror', error => { if (!/access control checks|network connection was lost/.test(error)) errors.push(String(error)); });
  const control = body => fetch(origin + '/qa/control', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await control({ position, ...(alternatives ? {} : { rules: { '/api/streams/movie/qa-film': { empty: true } } }) });
  await page.goto(origin + '/qa/bootstrap?detail=1');
  await page.waitForURL('**/media/movie/qa-film');
  await page.getByRole('heading', { name: 'Synthetic QA film' }).first().waitFor();
  const url = media.url(options, file);
  await page.evaluate(({ url, name, language }) => {
    sessionStorage.setItem('wadi.playback.qa-profile.clip', JSON.stringify({ stream: { addon_id: 'qa-addon', name, url }, target: { mediaType: 'movie', mediaId: 'qa-film', videoId: null } }));
    if (language) localStorage.setItem(JSON.stringify(['wadi.device.override.v1', 'qa-profile', 'movie', 'qa-film']), JSON.stringify({ preferred_audio_language: language }));
  }, { url, name, language });
  const started = Date.now();
  await page.goto(origin + '/media/movie/qa-film?playback=clip');
  const video = () => page.evaluate(() => {
    const video = document.querySelector('.player-viewport > video');
    return video && { time: video.currentTime, paused: video.paused, ready: video.readyState, width: video.videoWidth, duration: video.duration, rate: video.playbackRate, volume: video.volume, muted: video.muted, made: video.src.startsWith('blob:'), ahead: video.buffered.length ? video.buffered.end(video.buffered.length - 1) - video.currentTime : 0, behind: video.buffered.length ? video.currentTime - video.buffered.start(0) : 0, sound: video.webkitAudioDecodedByteCount };
  });
  const player = {
    page, media, errors, video, origin,
    shown: async () => { await page.locator('.player-chrome').waitFor({ state: 'attached' }); return Date.now() - started; },
    reveal: async () => { await page.mouse.move(300, 250); await page.mouse.move(320, 260); },
    button: name => page.getByRole('button', { name, exact: true }),
    seek: page.getByRole('slider', { name: 'Seek Synthetic QA film', exact: true }),
    settled: () => page.getByRole('status', { name: 'Loading stream', exact: true }).waitFor({ state: 'hidden' }),
    /** The time moves on, and is about where it should be. */
    async plays(from, within = 3) {
      let first;
      await expect.poll(async () => { const now = await video(); if (!now || now.ready < 3 || now.paused) return false; first ??= now.time; return now.time > first + .4 && now.time >= from - .3 && now.time < from + within + (now.time - first); }, { timeout: 15000, intervals: [100] }).toBe(true);
      return video();
    },
    async seekTo(fraction) { await this.reveal(); const box = await this.seek.boundingBox(); await this.seek.click({ position: { x: box.width * fraction, y: box.height / 2 } }); },
    /** The pitch of what the element puts out, once it is ours to listen to. */
    hears: expected => expect.poll(() => page.evaluate(async () => {
      const video = document.querySelector('.player-viewport > video');
      if (!window.probe) {
        const context = new AudioContext(), analyser = context.createAnalyser();
        analyser.fftSize = 8192;
        context.createMediaElementSource(video).connect(analyser).connect(context.destination);
        window.probe = { context, analyser };
      }
      const { context, analyser } = window.probe;
      await context.resume();
      const bins = new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(bins);
      const loudest = bins.indexOf(Math.max(...bins));
      return bins[loudest] > -70 ? Math.round(loudest * context.sampleRate / analyser.fftSize) : 0;
    }).then(hz => Math.abs(hz - expected) < 12 ? expected : hz), { timeout: 10000, intervals: [200] }).toBe(expected),
    /** What the subtitles say, with the time they say it at. */
    said: () => page.evaluate(() => ({ time: document.querySelector('.player-viewport > video')?.currentTime ?? 0, text: document.querySelector('.player-captions')?.textContent ?? '' })),
    /** The line for the moment is on screen, a few lines in a row, and never another one. */
    async reads(word = 'LINE', lines = 2) {
      const right = new Set(), wrong = [];
      await expect.poll(async () => {
        const { time, text } = await this.said(), here = time % 2, line = Math.floor(time / 2);
        const spoken = text.split('\n').filter(row => /\d/.test(row));
        // Away from the edges, because the words follow the clock a moment later.
        if (here > .6 && here < 1.5 && spoken.length === 1 && spoken[0] === `${word} ${line}`) right.add(line);
        else if (spoken.some(row => !row.startsWith(`${word} `) || Math.abs(Number(row.split(' ')[1]) - line) > 1)) wrong.push(`${time} ${text}`);
        return right.size;
      }, { timeout: 15000, intervals: [100] }).toBeGreaterThanOrEqual(lines);
      expect(wrong).toEqual([]);
    },
    tracks: page.getByRole('dialog', { name: 'Audio & subtitles', exact: true }),
    async openTracks() { await this.reveal(); await this.button(/^Audio & subtitles/).click(); },
    failure: text => page.locator('.failed-screen').filter({ hasText: text }).waitFor(),
    close: async () => { await context.close(); media.close(); fixture.close(); fixture.closeAllConnections(); },
  };
  return player;
}

const scenarios = {};
const plays = (name, options, file, { made, position = 0, hz, width = 640, ...rest } = {}) => {
  scenarios[name] = async use => {
    const player = await use(options, file, { position, ...rest });
    const firstFrame = await player.shown(), state = await player.plays(position);
    expect(state.made, made ? 'repackaged here' : 'handed to the browser').toBe(made);
    if (width) expect(state.width).toBe(width);
    if (hz && isChromium) await player.hears(hz);
    else if (state.sound !== undefined) expect(state.sound).toBeGreaterThan(0);
    await player.seekTo(.75); await player.settled();
    const later = await player.plays(state.duration * .75);
    return { firstFrame, at: later.time, peak: player.media.state.peak, requests: player.media.state.requests };
  };
};
const fails = (name, options, file, text, rest) => { scenarios[name] = async use => { const player = await use(options, file, rest); await player.failure(text); expect(await player.page.locator('.failed-screen').textContent()).not.toContain('token'); }; };

plays('MP4 H.264 AAC', 'cors', 'h264-aac.mp4', { made: false, position: 30 });
plays('MP4 with its index at the end', 'cors', 'h264-aac-tail.mp4', { made: false, position: 30 });
plays('MP4 without permission for web pages', 'closed', 'h264-aac.mp4', { made: false, position: 30 });
plays('MP4 without byte ranges', 'cors-norange', 'h264-aac.mp4', { made: true });
plays('MKV H.264 AAC', 'cors', 'h264-aac.mkv', { made: !isChromium, position: 30 });
plays('MKV Dolby Digital', 'cors', 'h264-ac3.mkv', { made: true, position: 30, hz: 440 });
plays('MKV Dolby Digital Plus', 'cors', 'h264-eac3.mkv', { made: true, position: 30, hz: 440 });
plays('MP4 Dolby Digital Plus', 'cors', 'h264-eac3.mp4', { made: isChromium, position: 30, hz: 440 });
plays('MKV DTS', 'cors', 'h264-dts.mkv', { made: true, position: 30, hz: 440 });
plays('TrueHD beside Dolby Digital', 'cors', 'truehd-ac3.mkv', { made: true, position: 30, hz: 440 });
plays('MPEG-TS', 'cors', 'h264-aac.ts', { made: true, position: 30 });
plays('AV1 Opus MKV', 'cors', 'av1-opus.mkv', { made: !isChromium, position: 20 });
plays('HEVC Dolby Digital Plus MKV', 'cors', 'hevc-eac3.mkv', { made: true, position: 30 });
plays('HEVC MP4 with the other tag', 'cors', 'hevc-hev1.mp4', { made: !isChromium, position: 30 });
plays('HLS', 'cors', 'hls.m3u8', { made: isChromium, position: 30 });
plays('Sound that begins after the picture', 'cors', 'late-sound.mkv', { made: true });
plays('Surround sound keeps its voices on two speakers', 'cors', 'surround.mkv', { made: true, position: 10, hz: 440 });
fails('TrueHD alone', 'cors', 'h264-truehd.mkv', "This device can't play its sound");
fails('AVI', 'cors', 'old.avi', "can't play its format");
fails('A web page', 'cors-page', 'h264-aac.mp4', 'Sent a web page');
fails('An expired link', 'cors', 'missing.mkv', 'Video not found');

scenarios['Unplayable sound moves to another source'] = async use => {
  const player = await use('cors', 'h264-truehd.mkv', { alternatives: true });
  await player.shown(); await player.plays(0);
  expect(player.media.state.peak).toBeLessThanOrEqual(2);
};
/** Plays on for this long without a pause of its own. */
const keepsPlaying = async (player, seconds) => {
  const { time } = await player.video(); await new Promise(done => setTimeout(done, seconds * 1000));
  expect((await player.video()).time - time).toBeGreaterThan(seconds - 1); expect(await player.page.locator('.failed-screen').count()).toBe(0);
};
for (const [name, options, file, muted] of [['Silence is not missing sound', 'closed', 'quiet.mp4'], ['A muted video is not missing sound', 'closed', 'h264-aac.mp4', true], ['A film known to have no sound track plays', 'cors', 'no-sound.mp4']]) scenarios[name] = async use => {
  const player = await use(options, file);
  await player.shown(); if (muted) { await player.reveal(); await player.button('Mute').click(); }
  await player.plays(0); await keepsPlaying(player, 6);
};
if (isChromium) scenarios['A film that seems to have lost its sound plays when asked again'] = async use => {
  const player = await use('closed', 'no-sound.mp4');
  await player.shown(); await player.failure("This device can't play its sound");
  await player.page.getByRole('button', { name: 'Try again', exact: true }).click();
  await player.settled(); await keepsPlaying(player, 6);
  await player.page.getByText('This video has no sound this browser can play.').waitFor();
};
scenarios['A full buffer never takes the picture on screen'] = async use => {
  // High bitrates fill a buffer long before thirty seconds are ready. This one takes ten.
  const player = await use('cors', 'h264-eac3.mkv', { position: 30, init: () => {
    const append = SourceBuffer.prototype.appendBuffer;
    SourceBuffer.prototype.appendBuffer = function (data) { const { buffered } = this; if (buffered.length && buffered.end(buffered.length - 1) - buffered.start(0) > 10) throw new DOMException('', 'QuotaExceededError'); append.call(this, data); };
  } });
  await player.shown(); await player.plays(30); await keepsPlaying(player, 14);
};
scenarios['Jumping about leaves nothing behind'] = async use => {
  const player = await use('cors', 'p1080-eac3.mkv', { position: 30 });
  await player.shown(); await player.plays(30);
  for (const fraction of [.8, .2, .9, .4, .7, .1, .6]) { await player.seekTo(fraction); await new Promise(done => setTimeout(done, 120 + Math.random() * 400)); }
  await player.settled(); await player.plays(72, 5); await keepsPlaying(player, 5);
  expect(player.media.state.peak).toBeLessThanOrEqual(2);
};
scenarios['Commentary is left for last and sound switches in place'] = async use => {
  const player = await use('cors', 'multi.mkv', { position: 30 });
  await player.shown(); await player.plays(30);
  const panel = player.page.getByRole('dialog', { name: 'Audio & subtitles', exact: true }), tracks = panel.getByRole('region', { name: 'Audio', exact: true });
  const openTracks = async () => { await player.reveal(); await player.button(/^Audio & subtitles/).click(); await panel.getByRole('tab', { name: 'Audio', exact: true }).click(); };
  const checked = async name => { await openTracks(); await expect(tracks.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true'); await player.page.keyboard.press('Escape'); };
  await openTracks(); await expect(tracks.getByRole('button')).toHaveText([/^English.*commentary/i, /^English/, /^Japanese/]); await player.page.keyboard.press('Escape');
  await checked(/^English(?!.*[Cc]ommentary)/);
  if (isChromium) await player.hears(440);
  await player.reveal(); await player.button(/^Playback speed/).click(); await player.page.getByRole('menuitemradio', { name: '1.5×' }).click();
  const before = await player.video(), requests = player.media.state.requests;
  await openTracks(); await tracks.getByRole('button', { name: /^Japanese/ }).click(); await player.page.keyboard.press('Escape');
  await player.plays(before.time, 6);
  // Faster playback keeps its pitch.
  if (isChromium) await player.hears(880);
  await checked(/^Japanese/);
  expect(await player.video()).toMatchObject({ rate: 1.5, volume: before.volume, muted: false });
  return { extraRequests: player.media.state.requests - requests };
};
// Every one of these is repackaged, because a browser that plays the file itself keeps the subtitles in it to itself.
for (const [name, file] of [['Subtitles in an MKV', 'srt.mkv'], ['Compressed subtitles', 'squeezed.mkv']]) scenarios[`${name} follow the film through jumps`] = async use => {
  const player = await use('cors', file);
  const firstFrame = await player.shown(); expect((await player.plays(0)).made).toBe(true);
  await player.reads();
  await player.seekTo(.75); await player.settled(); await player.reads();
  await player.seekTo(.1); await player.settled(); await player.reads();
  await player.reveal(); await player.button(/^Playback speed/).click(); await player.page.getByRole('menuitemradio', { name: '1.5×' }).click();
  await player.reads('LINE', 3);
  expect(player.media.state.peak).toBeLessThanOrEqual(2);
  return { firstFrame, requests: player.media.state.requests };
};
scenarios['A subtitle that began before the place to resume from is on'] = async use => {
  const player = await use('cors', 'srt.mkv', { position: 58 });
  await player.shown(); await player.plays(58);
  await expect.poll(async () => (await player.said()).text, { timeout: 5000 }).toContain('LINE STAYS');
  await player.reads(); expect(player.media.state.peak).toBeLessThanOrEqual(2);
  return { requests: player.media.state.requests };
};
scenarios['Full subtitles rather than signs, through another sound and other languages'] = async use => {
  const player = await use('cors', 'signs.mkv', { position: 20 });
  await player.shown(); await player.plays(20); await player.reads();
  await player.openTracks();
  await expect(player.tracks.getByRole('button', { name: 'English, In this file', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await player.tracks.getByRole('button', { name: /tracks in English/ }).click();
  await player.tracks.getByRole('button', { name: 'In this file, signs only' }).click();
  await expect.poll(async () => (await player.said()).text).toBe('SIGN');
  // Lines that went by while another track was on are there at once.
  await player.tracks.getByRole('button', { name: /^Spanish/ }).click(); await player.reads('LINEA');
  await player.tracks.getByRole('tab', { name: 'Audio', exact: true }).click();
  await player.tracks.getByRole('region', { name: 'Audio', exact: true }).getByRole('button', { name: /^English/ }).click();
  await player.reads('LINEA'); await player.page.keyboard.press('Escape');
  await player.seekTo(.8); await player.settled(); await player.reads('LINEA');
  expect(player.media.state.peak).toBeLessThanOrEqual(2);
};
scenarios['Subtitles survive a dropped connection'] = async use => {
  const player = await use('cors', 'p1080-srt.mkv', { position: 30 });
  await player.shown(); await player.reads();
  player.media.drop(true); await new Promise(done => setTimeout(done, 3000)); player.media.state.down = false;
  await player.seekTo(.7); await player.settled(); await player.reads();
};
scenarios['A fullscreen of the system gets the lines as they come'] = async use => {
  const player = await use('cors', 'srt.mkv', { position: 10 });
  await player.shown(); await player.reads();
  const lent = () => player.page.evaluate(() => { const [track] = document.querySelector('.player-viewport > video').textTracks; return track?.mode === 'showing' ? [...track.cues].map(cue => `${cue.startTime.toFixed(1)} ${cue.text}`) : []; });
  await player.page.evaluate(() => document.querySelector('.player-viewport > video').dispatchEvent(new Event('webkitbeginfullscreen')));
  await expect.poll(lent).toContain('12.2 LINE 6');
  await player.seekTo(.9); await player.settled(); await expect.poll(lent, { timeout: 10000 }).toContain('112.2 LINE 56');
  const cues = await lent(); expect(new Set(cues).size).toBe(cues.length); expect(cues).toContain('12.2 LINE 6');
  await player.page.evaluate(() => document.querySelector('.player-viewport > video').dispatchEvent(new Event('webkitendfullscreen')));
  await expect.poll(lent).toEqual([]);
};
scenarios['Subtitles from a provider without byte ranges'] = async use => {
  const player = await use('cors-norange', 'srt.mkv');
  await player.shown(); await player.reads(); expect(player.media.state.peak).toBe(1);
};
if (isChromium) for (const [name, init, partway] of [
  ['at once', () => { MediaSource.prototype.addSourceBuffer = () => { throw new DOMException('', 'NotSupportedError'); }; }],
  ['partway', () => { const append = SourceBuffer.prototype.appendBuffer; SourceBuffer.prototype.appendBuffer = function (data) { if (window.refusing) throw new DOMException('', 'InvalidStateError'); append.call(this, data); }; }, true],
]) scenarios[`Repackaging for the subtitles that goes wrong ${name} leaves the film to the browser`] = async use => {
  const player = await use('cors', 'srt.mkv', { position: 10, init });
  if (partway) { await player.shown(); await player.reads(); await player.page.evaluate(() => { window.refusing = true; }); await player.seekTo(.75); }
  await expect.poll(async () => (await player.video())?.made, { timeout: 15000 }).toBe(false);
  await player.shown(); await player.settled(); await player.plays(partway ? 90 : 10, 10); await player.seekTo(.5); await player.settled(); await player.plays(60);
  expect(await player.page.locator('.failed-screen').count()).toBe(0); expect(player.media.state.peak).toBeLessThanOrEqual(2);
};
if (isChromium) scenarios['Subtitles nobody may read leave everything as it was'] = async use => {
  const player = await use('closed', 'srt.mkv', { position: 10 });
  await player.shown(); expect((await player.plays(10)).made).toBe(false);
  await player.openTracks(); await expect(player.tracks.getByText('In this file')).toHaveCount(0);
};
scenarios['Sound the browser refuses leaves the other playing, and is not remembered'] = async use => {
  const player = await use('cors', 'one-refused.mkv', { position: 10 });
  await player.shown(); await player.plays(10); await player.reveal(); await player.button(/^Audio & subtitles/).click();
  const panel = player.page.getByRole('dialog', { name: 'Audio & subtitles', exact: true }), tracks = panel.getByRole('region', { name: 'Audio', exact: true });
  await panel.getByRole('tab', { name: 'Audio', exact: true }).click();
  await tracks.getByRole('button', { name: /^Japanese/ }).click();
  await player.page.getByText("This browser can't play that audio track").waitFor();
  await expect(tracks.getByRole('button', { name: /^English/ })).toHaveAttribute('aria-pressed', 'true');
  await player.plays(10, 15); if (isChromium) await player.hears(440);
  // Opening the film again must not insist on it either.
  await player.page.reload(); await player.shown(); await player.plays(0, 60); expect(await player.page.locator('.failed-screen').count()).toBe(0);
};
scenarios['Another language waits until someone asks for the source again'] = async use => {
  const player = await use('cors', 'other-language.mkv', { position: 10, language: 'eng' });
  await player.failure("This device can't play its sound");
  await player.button('Try again').click(); await player.shown(); await player.plays(10); if (isChromium) await player.hears(880);
  await player.page.getByText('so this is another language').waitFor();
};
scenarios['A dropped connection is picked up unseen'] = async use => {
  const player = await use('cors', 'p1080-eac3.mkv', { position: 30 });
  await player.shown(); await player.plays(30);
  player.media.drop(true); await new Promise(done => setTimeout(done, 4000)); player.media.state.down = false;
  await player.seekTo(.6); await player.settled();
  await player.plays(72);
  expect(await player.page.locator('.failed-screen').count()).toBe(0);
};
scenarios['A long outage says so and carries on from the same place'] = async use => {
  const player = await use('cors', 'p1080-eac3.mkv', { position: 30 });
  await player.shown(); await player.plays(30);
  player.media.drop(true);
  await player.seekTo(.8);
  await player.page.getByText('Connection lost. Reconnecting…').waitFor();
  player.media.state.down = false;
  await player.settled(); await player.plays(96);
};
scenarios['A provider that stays away fails with a reason'] = async use => {
  const player = await use('cors', 'p1080-eac3.mkv', { position: 30 });
  await player.shown(); await player.plays(30);
  player.media.drop(true); await player.seekTo(.8);
  await player.page.locator('.failed-screen').waitFor({ timeout: 50000 });
  await player.page.getByText(/Playback stopped at 1:[34]/).waitFor();
};
scenarios['A stalled connection is replaced'] = async use => {
  const player = await use('cors', 'p1080-eac3.mkv', { position: 30 });
  await player.shown(); await player.plays(30);
  player.media.state.stall = true; await player.seekTo(.8);
  await player.page.getByText('Connection lost. Reconnecting…').waitFor({ timeout: 14000 });
  player.media.state.stall = false;
  await player.settled(); await player.plays(96);
};
scenarios['A dropped connection in the browser\'s own player'] = async use => {
  const player = await use('closed', 'p1080-aac.mp4', { position: 30 });
  await player.shown(); await player.plays(30);
  player.media.drop(true); await player.seekTo(.8); await new Promise(done => setTimeout(done, 1500)); player.media.state.down = false;
  await player.settled(); await player.plays(96);
};
scenarios['Offline is named, and coming back resumes'] = async use => {
  const player = await use('cors', 'p1080-eac3.mkv', { position: 30 });
  await player.shown(); await player.plays(30);
  player.media.drop(true); await player.page.context().setOffline(true); await player.seekTo(.8);
  await player.page.getByText("You're offline").waitFor({ timeout: 50000 });
  player.media.state.down = false; await player.page.context().setOffline(false);
  await player.plays(96);
};
scenarios['The end is the end'] = async use => {
  const player = await use('cors', 'h264-eac3.mkv', { position: 112 });
  await player.shown();
  await expect.poll(async () => (await player.video()).paused, { timeout: 15000 }).toBe(true);
  expect((await player.video()).time).toBeGreaterThan(119);
  expect(await player.page.locator('.failed-screen').count()).toBe(0);
};
scenarios['A paused video stays put through quick seeks'] = async use => {
  const player = await use('cors', 'h264-eac3.mkv', { position: 30 });
  await player.shown(); await player.plays(30); await player.reveal(); await player.button('Pause').click();
  for (const fraction of [.8, .2, .9, .5]) await player.seekTo(fraction);
  await player.settled();
  const state = await player.video();
  expect(state).toMatchObject({ paused: true }); expect(state.time).toBeCloseTo(60, 0); expect(state.ready).toBeGreaterThanOrEqual(2);
  expect(player.media.state.peak).toBeLessThanOrEqual(2);
};
scenarios['A long film is read a little at a time'] = async use => {
  const player = await use('cors', 'long.mkv', { position: 600 });
  await player.shown(); await player.plays(600);
  await new Promise(done => setTimeout(done, 8000));
  const { bytes, peak } = player.media.state, from = Date.now();
  // At about 1 MB a second, this is what the player keeps ready and a little more.
  expect(bytes / 2 ** 20).toBeLessThan(120);
  await player.seekTo(.97); await player.settled(); await player.plays(3480, 60);
  return { megabytes: Math.round(bytes / 2 ** 20), peak: Math.max(peak, player.media.state.peak), seek: Date.now() - from };
};
if (!isChromium) scenarios['Repackaging works with only the iPhone kind of MediaSource'] = async use => {
  const player = await use('cors', 'h264-eac3.mkv', { position: 30, init: () => { delete window.MediaSource; } });
  await player.shown(); await player.plays(30); await player.seekTo(.75); await player.settled(); await player.plays(90);
  expect((await player.video()).made).toBe(true);
};

const names = Object.keys(scenarios).filter(name => name.toLowerCase().includes(filter.toLowerCase())), results = [];
// The slow ones first, so that they do not all wait for each other at the end.
const queue = [...names].reverse();
// A few at a time keeps timings honest and other work on the machine unharmed.
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let name = queue.shift(); name; name = queue.shift()) {
    const opened = [], started = Date.now();
    const use = async (...args) => { const player = await open(...args); opened.push(player); return player; };
    let result;
    try { const detail = await scenarios[name](use); expect(opened.flatMap(player => player.errors)).toEqual([]); result = { name, ok: true, ...detail }; }
    catch (error) {
      result = { name, ok: false, error: String(error.message).split('\n').slice(0, 6).join(' '), errors: opened.flatMap(player => player.errors), state: await opened[0]?.video().catch(() => null), page: (await opened[0]?.page.locator('body').innerText().catch(() => ''))?.replace(/\s+/g, ' ').slice(0, 240) };
    }
    await Promise.all(opened.map(player => player.close().catch(() => {})));
    result.seconds = (Date.now() - started) / 1000;
    results.push(result); console.log(JSON.stringify(result));
  }
}));
await browser.close();
const failed = results.filter(result => !result.ok);
console.log(`${browserName} ${browser.version()}: ${results.length - failed.length} of ${results.length} passed`);
if (failed.length) process.exitCode = 1;
