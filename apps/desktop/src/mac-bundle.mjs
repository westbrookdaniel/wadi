import { execFile, execFileSync } from 'node:child_process';
import { lstat, mkdir, open, readdir, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { promisify } from 'node:util';
import { newerVersion } from './release-files.mjs';
const run = async (program, ...args) => (await promisify(execFile)(program, args, { maxBuffer: 64 * 1024 * 1024 })).stdout;
const infoOf = async bundle => JSON.parse(await run('/usr/bin/plutil', '-convert', 'json', '-o', '-', join(bundle, 'Contents/Info.plist')));
/** Inside Electron, Node's own `rm` takes an app.asar for a folder and stops halfway. */
export const removeBundle = folder => run('/bin/rm', '-rf', folder);
const refuse = reason => { throw new Error(`Refused update: ${reason}`); };

/** The one app a zip holds. Throws when any entry would be written elsewhere, by its name or through a link. */
export function bundleName(entries) {
  const name = entries[0]?.split('/')[0], plain = new Set(entries.filter(entry => !entry.endsWith('/')));
  if (!/^[^.][^/]*\.app$/.test(name ?? '')) refuse('no app inside');
  for (const entry of entries) {
    const parts = entry.split('/');
    if (parts[0] !== name || parts.includes('..')) refuse('a file outside the app');
    for (let end = 1; end < parts.length; end++) if (plain.has(parts.slice(0, end).join('/'))) refuse('a file below a link');
  }
  return name;
}
/** Throws unless every file is as it was signed, Info.plist included. */
export const checkSeal = bundle => run('/usr/bin/codesign', '--verify', '--deep', '--strict', bundle);
async function noLinksOut(folder, root) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isSymbolicLink()) {
      const target = await realpath(path).catch(() => refuse('a broken link'));
      if (!target.startsWith(root + sep)) refuse('a link out of the app');
    } else if (entry.isDirectory()) await noLinksOut(path, root);
  }
}
async function architecture(program) {
  const file = await open(program), { buffer } = await file.read(Buffer.alloc(8), 0, 8, 0).finally(() => file.close());
  // One 64-bit Mach-O program, then its processor.
  return buffer.readUInt32LE(0) !== 0xfeedfacf ? null : { 0x0100000c: 'arm64', 0x01000007: 'x64' }[buffer.readUInt32LE(4)] ?? null;
}
/** Unpacks a downloaded update into an empty folder, and returns the app in it if it may replace the running one. */
export async function unpackBundle({ zip, folder, running, version, currentVersion, arch, system }) {
  await removeBundle(folder);
  try {
    const name = bundleName((await run('/usr/bin/zipinfo', '-1', zip)).split('\n').filter(Boolean));
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await run('/usr/bin/ditto', '-x', '-k', zip, folder);
    const next = join(await realpath(folder), name);
    if (!(await lstat(next)).isDirectory()) refuse('no app inside');
    await noLinksOut(next, next);
    await checkSeal(next);
    const [info, now] = await Promise.all([infoOf(next), infoOf(running)]);
    if (info.CFBundleIdentifier !== now.CFBundleIdentifier) refuse('another app');
    if (info.CFBundleShortVersionString !== version || !newerVersion(version, currentVersion)) refuse('another version');
    if (info.CFBundleExecutable !== now.CFBundleExecutable || await architecture(join(next, 'Contents/MacOS', info.CFBundleExecutable)) !== arch) refuse('another architecture');
    if (system.localeCompare(info.LSMinimumSystemVersion ?? '0', 'en', { numeric: true }) < 0) refuse('this macOS is too old');
    return next;
  } catch (error) { await removeBundle(folder); throw error; }
}
/**
 * Exchanges two folders in one step: whenever this stops, a whole app is in place.
 * Node cannot make this system call, but the scripting that comes with macOS can.
 */
export function exchange(a, b) {
  const script = "function run([a, b]) { ObjC.bindFunction('renamex_np', ['int', ['char *', 'char *', 'unsigned int']]); if ($.renamex_np(a, b, 2) !== 0) throw new Error('not exchanged'); }";
  execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, a, b], { stdio: 'ignore', timeout: 5000 });
}
