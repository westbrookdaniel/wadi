import { accessSync, constants, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { chmod, copyFile, open, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { exchange, unpackBundle } from './mac-bundle.mjs';

const writable = path => { try { accessSync(path, constants.W_OK); return true; } catch { return false; } };
// Windows answers the question above from the read-only mark alone.
const writableFolder = path => { const probe = join(path, `.wadi-${process.pid}`); try { writeFileSync(probe, ''); rmSync(probe); return true; } catch { return false; } };

/**
 * How this copy of Wadi can be replaced.
 * - `file`: which release file it needs, and `manual` the one to download by hand.
 * - `automatic`: false when only a person can replace it.
 * - `onQuit`: whether that may happen on an ordinary quit, which must be quick and never ask for a password.
 * - `reopens`: whether the installer opens Wadi again by itself.
 */
export function chooseInstaller({ platform, arch, execPath, resources, env, folder, currentVersion, system }) {
  if (platform === 'darwin') {
    const running = resolve(execPath, '../../..');
    // Not from a disk image, from the read-only copy macOS makes of a new download, or from someone else's app.
    const automatic = arch === 'arm64' && running.endsWith('.app') && writable(running) && writable(dirname(running))
      && statSync(dirname(running)).dev === statSync(dirname(folder)).dev;
    let next = null;
    return {
      file: 'mac', manual: arch === 'arm64' ? 'dmg' : null, automatic, onQuit: true, reopens: false, place: dirname(running),
      async prepare({ file, version }) { next = null; next = await unpackBundle({ zip: file, folder, running, version, currentVersion, arch, system }); },
      install: () => exchange(next, running),
      tidy: () => rm(folder, { recursive: true, force: true }),
    };
  }
  if (platform === 'win32') {
    // A copy for everyone on the computer needs an administrator.
    return { file: 'windows', manual: arch === 'x64' ? 'windows' : null, automatic: arch === 'x64', onQuit: writableFolder(dirname(execPath)), reopens: true, place: dirname(execPath),
      prepare: async () => {}, install: ({ updater, reopen }) => { if (!updater.install(true, reopen)) throw new Error('The installer did not start'); }, tidy: async () => {} };
  }
  const packaged = join(resources, 'package-type'), deb = existsSync(packaged) && readFileSync(packaged, 'utf8').trim() === 'deb';
  if (deb) return { file: 'deb', manual: arch === 'x64' ? 'deb' : null, automatic: arch === 'x64' && existsSync('/usr/bin/pkexec'), onQuit: false, reopens: false, place: dirname(execPath),
    prepare: async () => {}, install: ({ updater }) => { if (!updater.install(true, false)) throw new Error('Not installed'); }, tidy: async () => {} };
  const image = env.APPIMAGE, next = image && join(dirname(image), `.${basename(image)}.update`);
  return {
    file: 'appimage', manual: arch === 'x64' ? 'appimage' : null, automatic: arch === 'x64' && Boolean(image) && writable(image) && writable(dirname(image)), onQuit: true, reopens: false, place: image ? dirname(image) : dirname(execPath),
    async prepare({ file }) {
      try {
        const source = await open(file), { buffer } = await source.read(Buffer.alloc(20), 0, 20, 0).finally(() => source.close());
        // A Linux program for x64, marked as an AppImage.
        if (buffer.toString('latin1', 0, 4) !== '\x7fELF' || buffer.readUInt16LE(18) !== 0x3e || buffer.toString('latin1', 8, 10) !== 'AI') throw new Error('Refused update: not an AppImage for x64');
        await copyFile(file, next); await chmod(next, 0o755);
      } catch (error) { await rm(next, { force: true }); throw error; }
    },
    // One step, unlike electron-updater's own, which removes the old file first.
    install: () => renameSync(next, image),
    tidy: async () => { if (next) await rm(next, { force: true }); },
  };
}
