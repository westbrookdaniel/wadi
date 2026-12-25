// The one place that says which FFmpeg Wadi ships. Macs use the Jellyfin project's build. Its Windows and Linux
// builds include FDK AAC, which may not be shared together with GPL code, so those come from FFmpeg-Builds.
// To update: change a build's name, version, source and hashes together, then run the desktop tests on all three
// systems. FFmpeg-Builds deletes daily builds after two weeks, and keeps the last one of each month for two years.
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { copyFile, cp, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';

const run = promisify(execFile);
const jellyfin = (file, sha256) => ({
  url: `https://github.com/jellyfin/jellyfin-ffmpeg/releases/download/v8.1.3-2/jellyfin-ffmpeg_8.1.3-2_portable_${file}`, sha256,
  version: '8.1.3-Jellyfin',
  source: 'https://github.com/jellyfin/jellyfin-ffmpeg/tree/7250de8375a4959ac1c25c139ce9789fdac199fb',
  libraries: 'the "builder" folder there',
});
const shared = (file, sha256) => ({
  url: `https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-11-30-12-45/ffmpeg-n8.1.3-1018-g945159fc5b-${file}`, sha256,
  version: 'n8.1.3-1018-g945159fc5b-20261130',
  source: 'https://github.com/FFmpeg/FFmpeg/tree/945159fc5ba05803b630b64bfe62ace6d50b85ad',
  libraries: 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/c749f2e6531ef8ff4b83c5babe7af739d5243aa6/scripts.d',
});
export const ARCHIVES = {
  'darwin-arm64': jellyfin('macarm64-gpl.tar.xz', 'd898cc819e7c4e9219d6410ddbdaada0838f14bec6ff89e283639915394cb43f'),
  'darwin-x64': jellyfin('mac64-gpl.tar.xz', 'd394180f1155f84857544a48a99869f5741ccc50c5a1f73d2797429a2b326448'),
  'linux-arm64': shared('linuxarm64-gpl-shared-8.1.tar.xz', '3cf9679bd93da40c3c0baa18ad2ecff319e9a2ebca69633aa4b6095340bf1171'),
  'linux-x64': shared('linux64-gpl-shared-8.1.tar.xz', 'e74164b65c9ea1487ace76af2c1ff7b3b1476bd4d62bd584b0fd986e0a8f3222'),
  'win32-x64': shared('win64-gpl-shared-8.1.zip', 'c857d67074b27ebbe31f22aaffea840dbf471d199c141b7fa89f1f18c28c4022'),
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

/** Copies ffmpeg and ffprobe out of an unpacked archive, with the libraries they load. */
async function copyPrograms(unpacked, target, platform) {
  if (platform === 'darwin') {
    for (const name of ['ffmpeg', 'ffprobe']) await copyFile(join(unpacked, name), join(target, name));
    return;
  }
  const copy = (from, to, wanted) => cp(join(unpacked, from), to, { recursive: true, verbatimSymlinks: true, filter: path => basename(path) === from || wanted.test(basename(path)) });
  // Windows looks for libraries beside the program.
  if (platform === 'win32') { await copy('bin', target, /^(ffmpeg|ffprobe)\.exe$|\.dll$/); return; }
  // The Linux programs look in ../lib, counted from where they really are and not from a link to them.
  await copy('bin', join(target, 'bin'), /^(ffmpeg|ffprobe)$/);
  await copy('lib', join(target, 'lib'), /\.so\.\d+/);
  for (const name of ['ffmpeg', 'ffprobe']) await symlink(join('bin', name), join(target, name));
}

/** Puts the pinned ffmpeg and ffprobe, their licence from `licences` and their source notes in `target`, an empty or missing folder. */
export async function installMediaBinaries({ target, cache, licences, platform = process.platform, arch = process.arch }) {
  const source = ARCHIVES[`${platform}-${arch}`];
  if (!source) throw new Error(`Wadi has no FFmpeg for ${platform}-${arch}`);
  const path = await verifiedArchive(source, cache), unpacked = await mkdtemp(join(tmpdir(), 'wadi-ffmpeg-'));
  await mkdir(target, { recursive: true });
  try {
    // Git's tar comes first in some Windows shells, and cannot open a zip.
    const tar = process.platform === 'win32' ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
    // FFmpeg-Builds puts everything in one more folder.
    await run(tar, ['-xf', path, '-C', unpacked, ...(platform === 'darwin' ? [] : ['--strip-components=1'])]);
    await copyPrograms(unpacked, target, platform);
  } finally { await rm(unpacked, { recursive: true, force: true }); }
  const { stdout } = await run(join(target, platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'), ['-version'], { windowsHide: true });
  if (!stdout.startsWith(`ffmpeg version ${source.version} `)) throw new Error('The bundled FFmpeg is not the pinned version');
  if (/--enable-(nonfree|libfdk-aac)/.test(stdout)) throw new Error('The bundled FFmpeg may not be shared with others');
  await copyFile(join(licences, 'ffmpeg-license.txt'), join(target, 'FFmpeg-LICENSE.txt'));
  await writeFile(join(target, 'FFmpeg-build-notes.txt'), `Wadi includes ffmpeg, ffprobe and the libraries they need from the FFmpeg build below. Only their macOS signature is changed.
They are separate programs under the GNU General Public License, version 3 (see FFmpeg-LICENSE.txt).

Download:    ${source.url}
SHA-256:     ${source.sha256}
Source code: ${source.source}
Libraries:   The exact source of each one is named in ${source.libraries}
FFmpeg:      https://ffmpeg.org

${stdout.trim()}
`);
}
