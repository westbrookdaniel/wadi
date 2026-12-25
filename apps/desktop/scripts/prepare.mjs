import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { verifyMacBinaryArchitecture } from './binary-architecture.mjs';
import { installMediaBinaries } from './media-binaries.mjs';
import { rm, writeFile } from 'node:fs/promises';
const origin = new URL(process.env.WADI_WEB_ORIGIN ?? 'http://localhost:5173');
if (origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password) throw new Error('WADI_WEB_ORIGIN must be an origin, without a path or credentials');
if (origin.protocol !== 'https:' && !['localhost','127.0.0.1'].includes(origin.hostname)) throw new Error('Use HTTPS for the hosted app');
if (process.env.CI && origin.protocol !== 'https:') throw new Error('Release builds require an HTTPS WADI_WEB_ORIGIN');
// Only for scripts/update-test, whose releases are on this computer.
const updateFeed = process.env.WADI_UPDATE_FEED;
if (updateFeed && !/^http:\/\/127\.0\.0\.1:\d+\/$/.test(updateFeed)) throw new Error('WADI_UPDATE_FEED may only name this computer');
await writeFile('desktop-config.json', JSON.stringify({ origin: origin.origin, releaseRepository: process.env.WADI_RELEASE_REPOSITORY || 'westbrookdaniel/wadi', ...(updateFeed ? { updateFeed } : {}) }));
// Everything in this folder is shipped, so nothing from an earlier build may stay in it.
await rm('assets', { recursive: true, force: true });
await installMediaBinaries({ target: 'assets', cache: 'node_modules/.cache/wadi-ffmpeg', licences: 'resources' });
if (process.platform === 'darwin') for (const name of ['ffmpeg', 'ffprobe']) await verifyMacBinaryArchitecture(join('assets', name));

// Give the macOS development bundle the same visible name as packaged Wadi.
if (process.platform === 'darwin' && !process.env.CI) {
  const require = createRequire(import.meta.url);
  // Electron no longer downloads itself when it is installed.
  execFileSync(process.execPath, [require.resolve('electron/install.js')], { stdio: 'inherit' });
  const plist = join(dirname(require.resolve('electron/package.json')), 'dist/Electron.app/Contents/Info.plist');
  for (const key of ['CFBundleName', 'CFBundleDisplayName']) {
    try { execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :${key} Wadi`, plist], { stdio: 'ignore' }); }
    catch { execFileSync('/usr/libexec/PlistBuddy', ['-c', `Add :${key} string Wadi`, plist], { stdio: 'ignore' }); }
  }
}
