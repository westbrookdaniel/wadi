// node check-release.mjs <folder> <tag>: refuses a release that is not whole, and writes SHA256SUMS for all of it.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { newerVersion, releaseFiles } from '../src/release-files.mjs';

/** Reads the few lines of a latest*.yml that matter. */
export function readUpdateList(text) {
  const files = [...text.matchAll(/^ {2}- url: (\S+)\n {4}sha512: (\S+)\n {4}size: (\d+)$/gm)].map(([, url, sha512, size]) => ({ url, sha512, size: Number(size) }));
  return { version: /^version: (\S+)$/m.exec(text)?.[1], files };
}
async function digest(path) {
  const sha512 = createHash('sha512'), sha256 = createHash('sha256');
  let size = 0;
  for await (const part of createReadStream(path)) { size += part.length; sha512.update(part); sha256.update(part); }
  return { size, sha512: sha512.digest('base64'), sha256: sha256.digest('hex') };
}
export async function checkRelease(folder, tag) {
  const version = tag.replace(/^v/, ''), { dmg, mac, windows, deb, appimage } = releaseFiles(version);
  // What installed copies read, and what each of them must find there.
  const lists = { 'latest-mac.yml': [mac], 'latest.yml': [windows], 'latest-linux.yml': [appimage, deb] };
  // The block maps let an update download only what changed. An AppImage has its own inside.
  const expected = [dmg, mac, `${mac}.blockmap`, windows, `${windows}.blockmap`, deb, appimage, ...Object.keys(lists)].sort();
  const found = (await readdir(folder)).filter(name => name !== 'SHA256SUMS').sort();
  if (found.join() !== expected.join()) throw new Error(`A release has exactly these files:\n${expected.join('\n')}\nFound:\n${found.join('\n')}`);
  const digests = Object.fromEntries(await Promise.all(expected.map(async name => [name, await digest(join(folder, name))])));
  for (const [name, { size }] of Object.entries(digests)) if (!size) throw new Error(`${name} is empty`);
  for (const [list, names] of Object.entries(lists)) {
    const info = readUpdateList(await readFile(join(folder, list), 'utf8'));
    if (info.version !== version || !newerVersion(version, '0.0.0') || info.files.map(file => file.url).sort().join() !== [...names].sort().join()) throw new Error(`${list} does not describe ${tag}`);
    for (const { url, sha512, size } of info.files) if (digests[url].sha512 !== sha512 || digests[url].size !== size) throw new Error(`${list} does not match ${url}`);
  }
  const sums = expected.map(name => `${digests[name].sha256}  ${name}\n`).join('');
  await writeFile(join(folder, 'SHA256SUMS'), sums);
  return sums;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.stdout.write(await checkRelease(process.argv[2], process.argv[3]));
