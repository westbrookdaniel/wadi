import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkElectron, electronProblem } from '../scripts/electron-support.mjs';
import { ARCHIVES, verifiedArchive } from '../scripts/media-binaries.mjs';

test('an Electron that no longer gets fixes is a problem, and only then', async () => {
  assert.equal(electronProblem('45.8.2', '45.8.2'), null);
  assert.equal(electronProblem('45.8.2', '47.0.0'), null);
  assert.match(electronProblem('45.8.2', '48.0.0'), /no longer gets security fixes/);
  assert.match(electronProblem('^45.0.0', '45.8.2'), /exact/);
  const { devDependencies } = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
  assert.match(devDependencies.electron, /^\d+\.\d+\.\d+$/);
});
test('a registry that is down, slow or confused only warns', async () => {
  const answers = [async () => { throw new Error('offline'); }, async () => new Response('', { status: 503 }), async () => new Response('<html>'), async () => Response.json({})];
  for (const request of answers) {
    const warnings = [];
    assert.equal(await checkElectron('1.0.0', { request, warn: text => warnings.push(text) }), null);
    assert.equal(warnings.length, 1);
  }
  assert.match(await checkElectron('1.0.0', { request: async () => Response.json({ latest: '45.8.2' }), warn: assert.fail }), /Move to 45\.8\.2/);
});
test('the prepared programs come with their licence and source, and nothing that may not be shared', async () => {
  const shipped = name => readFile(new URL(`../assets/${name}`, import.meta.url), 'utf8');
  assert.match(await shipped('FFmpeg-LICENSE.txt'), /GNU GENERAL PUBLIC LICENSE\s+Version 3/);
  const notes = await shipped('FFmpeg-build-notes.txt');
  const { url, sha256, source } = ARCHIVES[`${process.platform}-${process.arch}`];
  for (const fact of [url, sha256, source]) assert.ok(notes.includes(fact), fact);
  assert.match(notes, /--enable-gpl .*--enable-version3/);
  assert.doesNotMatch(notes, /--enable-(nonfree|libfdk-aac)/);
});
test('FFmpeg is used only when it is exactly the pinned file', async () => {
  const cache = await mkdtemp(join(tmpdir(), 'wadi-archive-test-')), good = Buffer.from('the pinned file');
  const source = { url: 'https://example.invalid/ffmpeg.tar.xz', sha256: createHash('sha256').update(good).digest('hex') };
  let asked = 0;
  const serving = (...answers) => async () => { const answer = answers[Math.min(asked++, answers.length - 1)]; if (answer instanceof Error) throw answer; return new Response(answer); };
  try {
    await assert.rejects(verifiedArchive(source, cache, { download: serving('something else') }), /does not match its pinned SHA-256/);
    assert.equal(asked, 1, 'the wrong file is not asked for again');
    assert.deepEqual(await readdir(cache), []);
    asked = 0;
    const path = await verifiedArchive(source, cache, { pause: 0, download: serving(new Error('reset'), good) });
    assert.deepEqual(await readFile(path), good);
    await verifiedArchive(source, cache, { download: assert.fail });
    await writeFile(path, 'changed on disk'); asked = 0;
    await verifiedArchive(source, cache, { download: serving(good) });
    assert.deepEqual(await readFile(path), good);
    await rm(path); asked = 0;
    await assert.rejects(verifiedArchive(source, cache, { pause: 0, download: serving(new TypeError('fetch failed', { cause: new Error('offline') })) }), /Could not download .*: offline/);
    assert.equal(asked, 3);
  } finally { await rm(cache, { recursive: true, force: true }); }
  for (const { url, sha256 } of Object.values(ARCHIVES)) { assert.match(url, /^https:\/\/github\.com\/(jellyfin\/jellyfin-ffmpeg|FFmpeg-Builds\/FFmpeg-Builds)\/releases\/download\/(?!latest)/); assert.match(sha256, /^[0-9a-f]{64}$/); }
});
