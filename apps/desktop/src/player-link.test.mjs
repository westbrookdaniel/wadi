import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPlayerLink } from './player-link.mjs';

function setup(answer = false) {
  const opened = [], asked = [];
  return { opened, asked, run: value => openPlayerLink(value, { ask: async scheme => { asked.push(scheme); return answer; }, open: async url => { opened.push(url); } }) };
}
const source = encodeURIComponent('https://example.invalid/a b.mkv?token=a%2Fb&part=1');
// Every form the web app makes for a computer, with and without a place to start.
const links = [
  'vlc://https://example.invalid/a.mkv?part=1', 'mpv://https://example.invalid/a.mkv', `iina://weblink?url=${source}`,
  `vlc-x-callback://x-callback-url/stream?url=${source}`, `infuse://x-callback-url/play?url=${source}`, `infuse://x-callback-url/play?url=${source}&position=1930`,
  `open-vidhub://x-callback-url/open?url=${source}`, `open-vidhub://x-callback-url/play?url=${source}&position=1930`,
  'outplayer://example.invalid/a.mkv', 'moonplayer://open?url=https://example.invalid/a.mkv', `cineultra://playback?url=${source}`,
];
test('opens every known player link once, unchanged and without asking', async () => {
  const { run, opened, asked } = setup();
  for (const link of links) await run(link);
  assert.deepEqual(opened, links); assert.deepEqual(asked, []);
});
test('asks before opening any other kind of link', async () => {
  const refused = setup(); await refused.run('myplayer://play?url=1');
  assert.deepEqual([refused.asked, refused.opened], [['myplayer'], []]);
  const allowed = setup(true); await allowed.run('myplayer://play?url=1');
  assert.deepEqual(allowed.opened, ['myplayer://play?url=1']);
  const android = setup(); await android.run('intent://example.invalid/a.mkv#Intent;type=video/*;end');
  assert.deepEqual(android.opened, []);
});
test('never opens links that run code or reach local files, whatever the answer', async () => {
  const { run, opened, asked } = setup(true);
  for (const link of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/hosts', 'shell:startup', 'powershell:x', 'cmd:x', 'ms-settings:about', 'no scheme', ' vlc://x', '', null, undefined, 7, {}, ['vlc://x'], `vlc://${'a'.repeat(10000)}`]) await assert.rejects(run(link), /Unsupported player link/);
  assert.deepEqual([opened, asked], [[], []]);
});
test('passes on what the system says when nothing can open it', async () => {
  await assert.rejects(openPlayerLink('mpv://x', { ask: async () => true, open: async () => { throw new Error('No application found'); } }), /No application found/);
});
