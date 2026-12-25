import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkRelease } from '../scripts/check-release.mjs';
import { checkElectron, electronProblem } from '../scripts/electron-support.mjs';
import { releaseFiles } from './release-files.mjs';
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
test('a release is whole, and its lists describe exactly its files', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'wadi-release-test-')), names = releaseFiles('0.5.0');
  const entry = (name, text) => `  - url: ${name}\n    sha512: ${createHash('sha512').update(text).digest('base64')}\n    size: ${text.length}\n`;
  const list = (version, ...files) => `version: ${version}\nfiles:\n${files.map(name => entry(name, name)).join('')}path: ${files[0]}\nreleaseDate: '2026-01-01T00:00:00.000Z'\n`;
  const write = async (name, text = name) => writeFile(join(folder, name), text);
  const good = { 'latest.yml': list('0.5.0', names.windows), 'latest-mac.yml': list('0.5.0', names.mac), 'latest-linux.yml': list('0.5.0', names.appimage, names.deb).replace('size: 23\n', 'size: 23\n    blockMapSize: 5\n') };
  try {
    for (const name of [...Object.values(names), `${names.mac}.blockmap`, `${names.windows}.blockmap`]) await write(name);
    for (const [name, text] of Object.entries(good)) await write(name, text);
    const sums = await checkRelease(folder, 'v0.5.0');
    assert.equal(sums.trim().split('\n').length, 10); assert.equal(await readFile(join(folder, 'SHA256SUMS'), 'utf8'), sums);
    assert.match(sums, new RegExp(`^${createHash('sha256').update(names.deb).digest('hex')}  ${names.deb}$`, 'm'));
    await assert.rejects(checkRelease(folder, 'v0.5.1'), /exactly these files/);
    for (const [name, text, reason] of [['latest.yml', list('0.4.0', names.windows), /does not describe/], ['latest-mac.yml', list('0.5.0', names.dmg), /does not describe/], ['latest-linux.yml', list('0.5.0', names.deb), /does not describe/], [names.mac, 'other', /does not match/], [names.dmg, '', /empty/], ['extra', 'x', /exactly these files/]]) {
      await write(name, text); await assert.rejects(checkRelease(folder, 'v0.5.0'), reason);
      if (name === 'extra') await rm(join(folder, name)); else await write(name, good[name] ?? name);
    }
    await rm(join(folder, 'latest-mac.yml')); await assert.rejects(checkRelease(folder, 'v0.5.0'), /exactly these files/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});
