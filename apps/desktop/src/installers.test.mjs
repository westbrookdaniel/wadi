import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chooseInstaller, runningImage } from './installers.mjs';
import { bundleName, exchange } from './mac-bundle.mjs';
const root = realpathSync(mkdtempSync(join(tmpdir(), 'wadi-install-test-')));
after(() => rmSync(root, { recursive: true, force: true }));
const mac = process.platform === 'darwin' && process.arch === 'arm64' ? {} : { skip: 'needs an Apple Silicon Mac' };
const posix = process.platform === 'win32' ? { skip: 'needs file permissions' } : {};
let count = 0;
const place = () => { const folder = join(root, String(count++)); mkdirSync(folder); return folder; };

/** A signed app as small as they come. */
function app(folder, version, { id = 'com.example.updatetest', name = 'Wadi.app', system = '13.0', cpu = 0x0100000c, before = () => {}, broken = () => {} } = {}) {
  const bundle = join(folder, name), contents = join(bundle, 'Contents');
  mkdirSync(join(contents, 'MacOS'), { recursive: true }); mkdirSync(join(contents, 'Resources'));
  const key = (name, value) => `<key>${name}</key><string>${value}</string>`;
  writeFileSync(join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${key('CFBundleIdentifier', id)}${key('CFBundleShortVersionString', version)}${key('CFBundleExecutable', 'Wadi')}${key('CFBundlePackageType', 'APPL')}${key('LSMinimumSystemVersion', system)}</dict></plist>`);
  // The start of a program is enough: the seal covers any file, and nothing here runs it.
  const program = Buffer.alloc(64); program.writeUInt32LE(0xfeedfacf, 0); program.writeUInt32LE(cpu, 4);
  writeFileSync(join(contents, 'MacOS/Wadi'), program, { mode: 0o755 });
  writeFileSync(join(contents, 'Resources/version'), version);
  before(contents);
  execFileSync('codesign', ['--force', '--sign', '-', bundle], { stdio: 'ignore' });
  broken(contents);
  return bundle;
}
const zipped = bundle => { const zip = `${bundle}.zip`; execFileSync('ditto', ['-c', '-k', '--norsrc', '--noextattr', '--keepParent', bundle, zip]); return zip; };
const versionOf = bundle => readFileSync(join(bundle, 'Contents/Resources/version'), 'utf8');
function installed(options = {}) {
  const folder = place(), data = place(), bundle = app(folder, '0.4.0', options);
  const installer = chooseInstaller({ platform: 'darwin', arch: 'arm64', execPath: join(bundle, 'Contents/MacOS/Wadi'), folder: join(data, 'update'), currentVersion: '0.4.0', system: '15.1' });
  return { folder, data, bundle, installer };
}

test('a Mac app is exchanged whole, twice in a row, whatever it is called', mac, async () => {
  const { bundle, data } = installed({ name: 'My Wadi.app' });
  for (const version of ['0.5.0', '0.6.0']) {
    const installer = chooseInstaller({ platform: 'darwin', arch: 'arm64', execPath: join(bundle, 'Contents/MacOS/Wadi'), folder: join(data, 'update'), currentVersion: '0.4.0', system: '15.1' });
    assert.equal(installer.automatic, true);
    await installer.prepare({ file: zipped(app(place(), version)), version });
    await installer.install({}); assert.equal(versionOf(bundle), version);
    execFileSync('codesign', ['--verify', '--deep', '--strict', bundle]);
    await installer.tidy(); assert.deepEqual(readdirSync(data), []);
  }
});
test('a Mac update that is not exactly the expected app is refused, and nothing changes', mac, async () => {
  const { bundle, installer, data } = installed();
  const outside = place(); writeFileSync(join(outside, 'secret'), '');
  const cases = [
    [/another app/, app(place(), '0.5.0', { id: 'com.example.other' })],
    [/another version/, app(place(), '0.5.1')],
    [/another version/, app(place(), '0.3.0'), '0.3.0'],
    [/another architecture/, app(place(), '0.5.0', { cpu: 0x01000007 })],
    [/too old/, app(place(), '0.5.0', { system: '16' })],
    [/link/, app(place(), '0.5.0', { before: contents => symlinkSync(join(outside, 'secret'), join(contents, 'Resources/link')) })],
    [/codesign/, app(place(), '0.5.0', { broken: contents => writeFileSync(join(contents, 'Resources/version'), 'changed') })],
  ];
  for (const [reason, next, version = '0.5.0'] of cases) {
    await assert.rejects(installer.prepare({ file: zipped(next), version }), reason);
    assert.equal(versionOf(bundle), '0.4.0'); assert.deepEqual(readdirSync(data), []); await assert.rejects(installer.install({}));
  }
  const cut = zipped(app(place(), '0.5.0')); writeFileSync(cut, readFileSync(cut).subarray(0, 900));
  await assert.rejects(installer.prepare({ file: cut, version: '0.5.0' })); assert.equal(versionOf(bundle), '0.4.0');
});
test('an update that was changed, or whose app was moved or replaced, is not installed', mac, async () => {
  const { folder, bundle, installer, data } = installed();
  await installer.prepare({ file: zipped(app(place(), '0.5.0')), version: '0.5.0' });
  writeFileSync(join(data, 'update/Wadi.app/Contents/Resources/version'), 'tampered'); await assert.rejects(installer.install({}), /codesign/); assert.equal(versionOf(bundle), '0.4.0');
  await installer.prepare({ file: zipped(app(place(), '0.5.0')), version: '0.5.0' });
  renameSync(bundle, join(folder, 'Moved.app')); await assert.rejects(installer.install({}), /replaced or moved/); assert.equal(existsSync(bundle), false);
  app(folder, '0.9.0'); await assert.rejects(installer.install({}), /replaced or moved/); assert.equal(versionOf(bundle), '0.9.0');
});
test('an app opened through a link is replaced where it really is', mac, async () => {
  const { bundle, data } = installed(), link = join(place(), 'Wadi.app'); symlinkSync(bundle, link);
  const installer = chooseInstaller({ platform: 'darwin', arch: 'arm64', execPath: join(link, 'Contents/MacOS/Wadi'), folder: join(data, 'update'), currentVersion: '0.4.0', system: '15.1' });
  await installer.prepare({ file: zipped(app(place(), '0.5.0')), version: '0.5.0' }); await installer.install({});
  assert.equal(versionOf(bundle), '0.5.0'); assert.equal(realpathSync(link), bundle);
});
test('no file of a zip may land outside its app', () => {
  assert.equal(bundleName(['Wadi.app/', 'Wadi.app/Contents/', 'Wadi.app/Contents/Info.plist']), 'Wadi.app');
  for (const entries of [[], ['readme'], ['/tmp/Wadi.app/a'], ['../Wadi.app/a'], ['Wadi.app/a', 'other'], ['Wadi.app/../../a'], ['Wadi.app/a', 'Wadi.app/a/b'], ['Wadi.app/a/b', 'Wadi.app/a'], ['.app/a']]) assert.throws(() => bundleName(entries), /Refused update/);
});
test('stopping an exchange at any moment leaves a whole app', mac, async () => {
  const folder = place(), a = app(folder, '0.4.0'), b = app(place(), '0.5.0');
  const program = `import { exchange } from ${JSON.stringify(new URL('./mac-bundle.mjs', import.meta.url).href)}; process.stdout.write('go'); for (;;) exchange(${JSON.stringify(a)}, ${JSON.stringify(b)});`;
  for (let round = 0; round < 12; round++) {
    const child = spawn(process.execPath, ['--input-type=module', '-e', program], { stdio: ['ignore', 'pipe', 'ignore'], detached: true });
    await once(child.stdout, 'data');
    const until = Date.now() + 80 + round * 17;
    while (Date.now() < until) assert.ok(existsSync(join(a, 'Contents/MacOS/Wadi')));
    // The whole group: Wadi and the program that makes the exchange.
    process.kill(-child.pid, 'SIGKILL'); await once(child, 'exit');
    assert.deepEqual([versionOf(a), versionOf(b)].sort(), ['0.4.0', '0.5.0']); execFileSync('codesign', ['--verify', '--strict', a]);
  }
  assert.throws(() => exchange(a, join(folder, 'missing'))); assert.ok(versionOf(a));
});
test('a disk that is full leaves the app alone', mac, async () => {
  const { bundle, installer } = installed(), folder = place(), image = join(folder, 'small.dmg'), mount = join(folder, 'mount'); mkdirSync(mount);
  execFileSync('hdiutil', ['create', '-quiet', '-size', '6m', '-fs', 'HFS+', '-volname', 'wadi-update-test', image]);
  execFileSync('hdiutil', ['attach', '-quiet', '-nobrowse', '-mountpoint', mount, image]);
  try {
    const big = app(place(), '0.5.0', { before: contents => writeFileSync(join(contents, 'Resources/big'), Buffer.alloc(9e6)) });
    const onSmall = chooseInstaller({ platform: 'darwin', arch: 'arm64', execPath: join(bundle, 'Contents/MacOS/Wadi'), folder: join(mount, 'update'), currentVersion: '0.4.0', system: '15.1' });
    assert.equal(onSmall.automatic, false, 'an exchange needs one disk');
    await assert.rejects(onSmall.prepare({ file: zipped(big), version: '0.5.0' }));
    assert.equal(existsSync(join(mount, 'update')), false); assert.equal(versionOf(bundle), '0.4.0'); assert.equal(installer.automatic, true);
  } finally { execFileSync('hdiutil', ['detach', '-quiet', '-force', mount]); }
});
test('an app that this person may not change is left to them', posix, () => {
  const choose = bundle => chooseInstaller({ platform: 'darwin', arch: 'arm64', execPath: join(bundle, 'Contents/MacOS/Wadi'), folder: join(root, 'update'), currentVersion: '0.4.0', system: '15.1' }).automatic;
  const folder = place(), bundle = join(folder, 'Wadi.app'); mkdirSync(bundle); assert.equal(choose(bundle), true);
  chmodSync(bundle, 0o555); assert.equal(choose(bundle), false, 'another person’s app'); chmodSync(bundle, 0o755);
  chmodSync(folder, 0o555); assert.equal(choose(bundle), false, 'a folder that cannot be changed'); chmodSync(folder, 0o755);
});

function appimage({ machine = 0x3e, magic = 'AI\x02', text } = {}) {
  const file = Buffer.alloc(64); file.write('\x7fELF', 0, 'latin1'); file.write(magic, 8, 'latin1'); file.writeUInt16LE(machine, 18); file.write(text, 32);
  const path = join(place(), 'download'); writeFileSync(path, file); return path;
}
const linux = (image, resources = root, options) => chooseInstaller({ platform: 'linux', arch: 'x64', execPath: join(resources, 'wadi'), resources, image, ...options });
test('an AppImage is replaced in one step under the name it has', posix, async () => {
  const folder = place(), image = join(folder, 'Wadi 0.4.0.AppImage'); cpSync(appimage({ text: 'old' }), image);
  for (const text of ['new', 'newest']) {
    const installer = linux(image); assert.equal(installer.automatic, true);
    await installer.prepare({ file: appimage({ text }) }); installer.install({});
    assert.match(readFileSync(image, 'latin1'), new RegExp(`${text}\0`)); assert.equal(statSync(image).mode & 0o777, 0o755); assert.deepEqual(readdirSync(folder), ['Wadi 0.4.0.AppImage']);
  }
  const installer = linux(image);
  for (const wrong of [{ machine: 0xb7 }, { magic: 'no' }]) await assert.rejects(installer.prepare({ file: appimage({ ...wrong, text: 'wrong' }) }), /not an AppImage/);
  assert.throws(() => installer.install({})); assert.match(readFileSync(image, 'latin1'), /newest/);
  // Killed between the two: what was prepared goes at the next start.
  await installer.prepare({ file: appimage({ text: 'left' }) }); await linux(image).tidy(); assert.deepEqual(readdirSync(folder), ['Wadi 0.4.0.AppImage']);
  chmodSync(folder, 0o555); assert.equal(linux(image).automatic, false); chmodSync(folder, 0o755);
  // Someone puts a newer one there while Wadi is open.
  await installer.prepare({ file: appimage({ text: 'late' }) }); rmSync(image); cpSync(appimage({ text: 'by hand' }), image);
  assert.throws(() => installer.install({}), /replaced or moved/); assert.match(readFileSync(image, 'latin1'), /by hand/);
});
test('only the AppImage that Wadi runs from counts as its own', posix, () => {
  const mount = place(), other = place(), env = { APPIMAGE: '/home/viewer/Wadi.AppImage', APPDIR: mount };
  assert.equal(runningImage({ env, execPath: join(mount, 'wadi') }), env.APPIMAGE);
  // Opened from a terminal that is itself an AppImage, whose file must never be replaced by Wadi.
  assert.equal(runningImage({ env, execPath: join(other, 'wadi') }), null);
  for (const env of [{}, { APPIMAGE: '/a' }, { APPDIR: mount }]) assert.equal(runningImage({ env, execPath: join(mount, 'wadi') }), null);
  assert.deepEqual([linux(null).automatic, linux(null).manual], [false, 'appimage']);
});
/** What an installer that asks for a password was given to check. */
const download = () => { const file = join(place(), 'download'); writeFileSync(file, 'installer'); return { file, version: '0.5.0', sha512: createHash('sha512').update('installer').digest('base64') }; };
test('a .deb asks for one password, for the file that was checked, and changes nothing else', posix, async () => {
  const system = place(), resources = place(), asked = [], update = download();
  writeFileSync(join(resources, 'package-type'), 'deb'); writeFileSync(join(resources, 'wadi'), '');
  const choose = (run = async (...args) => { asked.push(args); }) => linux(null, resources, { root: system, run });
  for (const path of ['usr/bin/pkexec', 'usr/bin/apt-get', 'var/lib/dpkg/info/wadi.list']) {
    assert.equal(choose().automatic, false, `without ${path}`);
    mkdirSync(join(system, path, '..'), { recursive: true }); writeFileSync(join(system, path), '');
  }
  const installer = choose(); assert.deepEqual([installer.file, installer.manual, installer.automatic, installer.onQuit], ['deb', 'deb', true, false]);
  await installer.prepare(update); await installer.install({});
  assert.equal(asked.length, 1); assert.equal(asked[0][0], join(system, 'usr/bin/pkexec')); assert.deepEqual([asked[0][1][1], asked[0][1].at(-1)], [join(system, 'usr/bin/apt-get'), update.file]);
  const cancelled = choose(async () => { throw new Error('126'); }); await cancelled.prepare(update); await assert.rejects(cancelled.install({}), /126/);
  writeFileSync(update.file, 'changed'); await assert.rejects(installer.install({}), /changed/);
  writeFileSync(join(resources, 'new'), ''); renameSync(join(resources, 'new'), join(resources, 'wadi')); await assert.rejects(installer.install({}), /replaced or moved/);
  assert.equal(asked.length, 1);
});
test('Windows runs the installer silently, and opens Wadi only after the button', async () => {
  const installer = chooseInstaller({ platform: 'win32', arch: 'x64', execPath: join(place(), 'Wadi.exe') }), asked = [], update = download();
  assert.deepEqual([installer.automatic, installer.onQuit, installer.reopens], [true, true, true]);
  await installer.prepare(update);
  const updater = { install: (...args) => { asked.push(args); return true; } };
  for (const reopen of [false, true]) await installer.install({ updater, reopen });
  assert.deepEqual(asked, [[true, false], [true, true]]);
  await assert.rejects(installer.install({ updater: { install: () => false } }), /did not start/);
  rmSync(update.file); await assert.rejects(installer.install({ updater })); assert.equal(asked.length, 2);
  assert.equal(chooseInstaller({ platform: 'win32', arch: 'x64', execPath: join(root, 'missing', 'Wadi.exe') }).onQuit, false);
});
