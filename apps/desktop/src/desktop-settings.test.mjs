import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { lookSchema, openDesktopSettings } from './desktop-settings.mjs';
const unset = { reopen: undefined, updateAttempts: undefined };

test('keeps every window setting when one changes', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'wadi-settings-')), file = join(folder, 'new', 'desktop-settings.json');
  try {
    const settings = await openDesktopSettings(file);
    assert.deepEqual(settings.values, { ...unset, startFullscreen: false, size: 100, background: '#0c0e12' });
    await Promise.all([settings.save({ size: 125 }), settings.save({ startFullscreen: true }), settings.save({ background: '#f6eddd' })]);
    const kept = { startFullscreen: true, size: 125, background: '#f6eddd' };
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), kept);
    assert.deepEqual((await openDesktopSettings(file)).values, { ...unset, ...kept });
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('opens settings from an older version, and ignores values it cannot use', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'wadi-settings-')), file = join(folder, 'desktop-settings.json');
  try {
    await writeFile(file, '{"startFullscreen":true}');
    assert.deepEqual((await openDesktopSettings(file)).values, { ...unset, startFullscreen: true, size: 100, background: '#0c0e12' });
    await writeFile(file, '{"size":9000,"background":"red"}');
    assert.deepEqual((await openDesktopSettings(file)).values, { ...unset, startFullscreen: false, size: 100, background: '#0c0e12' });
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('remembers a restart once, and opens only a page of Wadi', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'wadi-settings-')), file = join(folder, 'desktop-settings.json');
  try {
    const reopen = { path: '/media/series/tt0000001:1:2', fullscreen: true }, updateAttempts = { version: '0.5.0', count: 1 };
    await (await openDesktopSettings(file)).save({ reopen, updateAttempts });
    const next = await openDesktopSettings(file); assert.deepEqual([next.values.reopen, next.values.updateAttempts], [reopen, updateAttempts]);
    await next.save({ reopen: undefined });
    const last = await openDesktopSettings(file); assert.deepEqual([last.values.reopen, last.values.updateAttempts], [undefined, updateAttempts]);
    for (const path of ['//example.invalid', 'https://example.invalid', '/a?b', '']) { await writeFile(file, JSON.stringify({ reopen: { path, fullscreen: false } })); assert.equal((await openDesktopSettings(file)).values.reopen, undefined, path); }
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('the page can change nothing else through this', () => {
  assert.throws(() => lookSchema.parse({ startFullscreen: true }));
  assert.throws(() => lookSchema.parse({ size: 1000 }));
  assert.throws(() => lookSchema.parse({ background: 'url(x)' }));
});
