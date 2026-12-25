// The one place that says which FFmpeg Wadi ships. Every system gets the same version, built in public by
// the Jellyfin project. To update: change the version, tag commit and hashes together (GitHub lists each
// file's SHA-256 on the release), then run the desktop tests on all three systems.
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const FFMPEG_VERSION = '8.1.3-2';
export const FFMPEG_COMMIT = '7250de8375a4959ac1c25c139ce9789fdac199fb';
const REPOSITORY = 'https://github.com/jellyfin/jellyfin-ffmpeg';
const archive = (file, sha256) => ({ url: `${REPOSITORY}/releases/download/v${FFMPEG_VERSION}/jellyfin-ffmpeg_${FFMPEG_VERSION}_portable_${file}`, sha256 });
export const ARCHIVES = {
  'darwin-arm64': archive('macarm64-gpl.tar.xz', 'd898cc819e7c4e9219d6410ddbdaada0838f14bec6ff89e283639915394cb43f'),
  'darwin-x64': archive('mac64-gpl.tar.xz', 'd394180f1155f84857544a48a99869f5741ccc50c5a1f73d2797429a2b326448'),
  'linux-arm64': archive('linuxarm64-gpl.tar.xz', '6522585818059cc886363fb1dee86ac9b8579fec3b914337fb92974ef9eb9884'),
  'linux-x64': archive('linux64-gpl.tar.xz', '1df84d04c4322902dba81c290508cdf3d89524d210b9fe03154bea6c4e3bfbb6'),
  'win32-x64': archive('win64-clang-gpl.zip', 'b65dd5011a80b5abec08bd559489cf188217238c8e38b5bf553504c974f5694d'),
};

const matches = (bytes, sha256) => createHash('sha256').update(bytes).digest('hex') === sha256;

/** The path of an archive whose contents have just been checked, downloaded only when there is no good copy yet. */
export async function verifiedArchive({ url, sha256 }, cache, { download = fetch, attempts = 3, pause = 2000 } = {}) {
  const path = join(cache, `${sha256}-${url.split('/').at(-1)}`);
  const saved = await readFile(path).catch(() => null);
  if (saved && matches(saved, sha256)) return path;
  let bytes;
  for (let attempt = 1; !bytes; attempt++) {
    try {
      const response = await download(url, { signal: AbortSignal.timeout(300000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      bytes = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      // Node says only "fetch failed", and keeps the reason in the cause.
      if (attempt >= attempts) throw new Error(`Could not download ${url}: ${error.cause?.message ?? error.message}`);
      await new Promise(done => setTimeout(done, pause * attempt));
    }
  }
  // Never retried: the wrong bytes are a reason to stop, not to ask again.
  if (!matches(bytes, sha256)) throw new Error(`${url} does not match its pinned SHA-256`);
  await mkdir(cache, { recursive: true });
  await writeFile(`${path}.part`, bytes);
  await rename(`${path}.part`, path);
  return path;
}

/** Puts the pinned ffmpeg and ffprobe, their licences from `licences` and their source notes in `target`. */
export async function installMediaBinaries({ target, cache, licences, platform = process.platform, arch = process.arch }) {
  const source = ARCHIVES[`${platform}-${arch}`];
  if (!source) throw new Error(`Wadi has no FFmpeg for ${platform}-${arch}`);
  const path = await verifiedArchive(source, cache), unpacked = await mkdtemp(join(tmpdir(), 'wadi-ffmpeg-'));
  const suffix = platform === 'win32' ? '.exe' : '';
  try {
    // Git's tar comes first in some Windows shells, and cannot open a zip.
    await run(process.platform === 'win32' ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar', ['-xf', path, '-C', unpacked, 'ffmpeg' + suffix, 'ffprobe' + suffix]);
    await mkdir(target, { recursive: true });
    for (const name of ['ffmpeg', 'ffprobe']) {
      const file = join(target, name + suffix);
      // A new file each time: macOS remembers the signature of the old one.
      await rm(file, { force: true });
      await copyFile(join(unpacked, name + suffix), file);
      await chmod(file, 0o755);
    }
  } finally { await rm(unpacked, { recursive: true, force: true }); }
  const { stdout } = await run(join(target, 'ffmpeg' + suffix), ['-version'], { windowsHide: true });
  if (!stdout.startsWith(`ffmpeg version ${FFMPEG_VERSION.split('-')[0]}-Jellyfin `)) throw new Error('The bundled FFmpeg is not the pinned version');
  await copyFile(join(licences, 'ffmpeg-license.txt'), join(target, 'FFmpeg-LICENSE.txt'));
  // Its licence asks for the whole text beside every copy. The Mac programs are built without it.
  const fdk = stdout.includes('--enable-libfdk-aac');
  if (fdk) await copyFile(join(licences, 'fdk-aac-license.txt'), join(target, 'FDK-AAC-LICENSE.txt'));
  await writeFile(join(target, 'FFmpeg-build-notes.txt'), `Wadi includes the ffmpeg and ffprobe programs from jellyfin-ffmpeg ${FFMPEG_VERSION}. Only their macOS signature is changed.
They are separate programs under the GNU General Public License, version 3 (see FFmpeg-LICENSE.txt).

Download:    ${source.url}
SHA-256:     ${source.sha256}
Source code: ${REPOSITORY}/tree/${FFMPEG_COMMIT}
             The "builder" and "msys2" folders there name the exact source of every library included.
FFmpeg:      https://ffmpeg.org
${fdk ? `
They include Fedora's Third-Party Modified Version of the Fraunhofer FDK AAC Codec Library for Android, under its own
licence (see FDK-AAC-LICENSE.txt). Source code: https://gitlab.freedesktop.org/wtaymans/fdk-aac-stripped
` : ''}
${stdout.trim()}
`);
}
