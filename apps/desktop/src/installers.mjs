import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, createReadStream, existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { copyFile, open, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { checkSeal, exchange, removeBundle, unpackBundle } from './mac-bundle.mjs';

const writable = path => { try { accessSync(path, constants.W_OK); return true; } catch { return false; } };
// Windows answers the question above from the read-only mark alone.
const writableFolder = path => { const probe = join(path, `.wadi-${process.pid}`); try { writeFileSync(probe, ''); rmSync(probe); return true; } catch { return false; } };
// Nothing here may throw while Wadi starts, or no update could ever repair it.
const real = path => { try { return realpathSync(path); } catch { return path; } };
const disk = path => { try { return statSync(path).dev; } catch { return null; } };
const identity = path => { try { const { dev, ino } = statSync(path); return `${dev}:${ino}`; } catch { return null; } };
/** Someone may have put another version there since Wadi opened, which an older update must not replace. */
const sameAs = path => { const before = identity(path); return () => { if (!before || identity(path) !== before) throw new Error('Wadi was replaced or moved'); }; };
/** For installers that ask for a password: it is given for the file that was checked, and no other. */
function checkedFile() {
  let wanted;
  return {
    async prepare(update) { wanted = update; },
    async file() {
      const hash = createHash('sha512');
      for await (const part of createReadStream(wanted.file)) hash.update(part);
      if (hash.digest('base64') !== wanted.sha512) throw new Error('The download was changed');
      return wanted.file;
    },
  };
}
/** The AppImage that Wadi runs from. A program that was started by another AppImage inherits that one's name. */
export function runningImage({ env, execPath }) {
  return env.APPIMAGE && env.APPDIR && real(execPath).startsWith(real(env.APPDIR) + sep) ? env.APPIMAGE : null;
}

/**
 * How this copy of Wadi can be replaced.
 * - `file`: which release file it needs, and `manual` the one to download by hand.
 * - `automatic`: false when only a person can replace it.
 * - `onQuit`: whether that may happen on an ordinary quit, which must be quick and never ask for a password.
 * - `reopens`: whether the installer opens Wadi again by itself.
 */
export function chooseInstaller({ platform, arch, execPath, resources, image, folder, currentVersion, system, root = '/', run = promisify(execFile) }) {
  if (platform === 'darwin') {
    // Without links on the way, or the exchange would take the link for the app.
    const running = real(resolve(execPath, '../../..')), unchanged = sameAs(running);
    // Not from a disk image, from the read-only copy macOS makes of a new download, or from someone else's app.
    const automatic = arch === 'arm64' && running.endsWith('.app') && writable(running) && writable(dirname(running))
      && disk(dirname(running)) === disk(dirname(folder));
    let next = null;
    return {
      file: 'mac', manual: arch === 'arm64' ? 'dmg' : null, automatic, onQuit: true, reopens: false, place: dirname(running),
      async prepare({ file, version }) { next = null; next = await unpackBundle({ zip: file, folder, running, version, currentVersion, arch, system }); },
      // It may have waited for days.
      async install() { await checkSeal(next); unchanged(); exchange(next, running); },
      tidy: () => removeBundle(folder),
    };
  }
  if (platform === 'win32') {
    const download = checkedFile();
    // A copy for everyone on the computer needs an administrator.
    return { file: 'windows', manual: arch === 'x64' ? 'windows' : null, automatic: arch === 'x64', onQuit: writableFolder(dirname(execPath)), reopens: true, place: dirname(execPath),
      prepare: download.prepare, install: async ({ updater, reopen }) => { await download.file(); if (!updater.install(true, reopen)) throw new Error('The installer did not start'); }, tidy: async () => {} };
  }
  const packaged = join(resources, 'package-type'), deb = existsSync(packaged) && readFileSync(packaged, 'utf8').trim() === 'deb';
  if (deb) {
    const download = checkedFile(), unchanged = sameAs(execPath), pkexec = join(root, 'usr/bin/pkexec'), apt = join(root, 'usr/bin/apt-get');
    // Other systems repackage the .deb, and then only their own package manager may replace it.
    const automatic = arch === 'x64' && [pkexec, apt, join(root, 'var/lib/dpkg/info/wadi.list')].every(existsSync);
    return { file: 'deb', manual: arch === 'x64' ? 'deb' : null, automatic, onQuit: false, reopens: false, place: dirname(execPath), prepare: download.prepare, tidy: async () => {},
      // Not electron-updater's own: when its password window is cancelled it opens a second one, and it leaves a half installed package when something is missing.
      // This changes nothing in either case, and never installs an older version.
      async install() { unchanged(); await run(pkexec, ['--disable-internal-agent', apt, 'install', '-y', '--no-remove', '-o', 'DPkg::Lock::Timeout=60', await download.file()], { maxBuffer: 64 * 1024 * 1024 }); } };
  }
  const next = image && join(dirname(image), `.${basename(image)}.update`), unchanged = image && sameAs(image);
  return {
    file: 'appimage', manual: arch === 'x64' ? 'appimage' : null, automatic: arch === 'x64' && Boolean(image) && writable(image) && writable(dirname(image)), onQuit: true, reopens: false, place: image ? dirname(image) : dirname(execPath),
    async prepare({ file }) {
      try {
        const source = await open(file), { buffer } = await source.read(Buffer.alloc(20), 0, 20, 0).finally(() => source.close());
        // A Linux program for x64, marked as an AppImage.
        if (buffer.toString('latin1', 0, 4) !== '\x7fELF' || buffer.readUInt16LE(18) !== 0x3e || buffer.toString('latin1', 8, 10) !== 'AI') throw new Error('Refused update: not an AppImage for x64');
        await copyFile(file, next);
        // On the disk before it takes the place of the old one, also if the power fails.
        const copy = await open(next, 'r+'); try { await copy.chmod(0o755); await copy.sync(); } finally { await copy.close(); }
      } catch (error) { await rm(next, { force: true }); throw error; }
    },
    // One step, unlike electron-updater's own, which removes the old file first.
    install: () => { unchanged(); renameSync(next, image); },
    tidy: async () => { if (next) await rm(next, { force: true }); },
  };
}
