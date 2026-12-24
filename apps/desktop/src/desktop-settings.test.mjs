import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { lookSchema, openDesktopSettings } from './desktop-settings.mjs';

test('keeps every window setting when one changes', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'wadi-settings-')), file = join(folder, 'new', 'desktop-settings.json');
  try {
    const settings = await openDesktopSettings(file);
    assert.deepEqual(settings.values, { startFullscreen: false, size: 100, background: '#0c0e12' });
    await Promise.all([settings.save({ size: 125 }), settings.save({ startFullscreen: true }), settings.save({ background: '#f6eddd' })]);
    const kept = { startFullscreen: true, size: 125, background: '#f6eddd' };
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), kept);
    assert.deepEqual((await openDesktopSettings(file)).values, kept);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('opens settings from an older version, and ignores values it cannot use', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'wadi-settings-')), file = join(folder, 'desktop-settings.json');
  try {
    await writeFile(file, '{"startFullscreen":true}');
    assert.deepEqual((await openDesktopSettings(file)).values, { startFullscreen: true, size: 100, background: '#0c0e12' });
    await writeFile(file, '{"size":9000,"background":"red"}');
    assert.deepEqual((await openDesktopSettings(file)).values, { startFullscreen: false, size: 100, background: '#0c0e12' });
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('the page can change nothing else through this', () => {
  assert.throws(() => lookSchema.parse({ startFullscreen: true }));
  assert.throws(() => lookSchema.parse({ size: 1000 }));
  assert.throws(() => lookSchema.parse({ background: 'url(x)' }));
});
