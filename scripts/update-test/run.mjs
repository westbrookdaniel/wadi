// Installs one version of Wadi, publishes the next on this computer and lets the app update itself.
// node scripts/update-test/run.mjs mac|windows|windows-everyone|appimage|deb [--hidden] [--keep] [--applications]
// applications.sh explains the last one, which is only for a Mac with someone in front of it.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, realpathSync } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, stat } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { releaseFiles } from '../../apps/desktop/src/release-files.mjs';

const kind = process.argv[2], hidden = process.argv.includes('--hidden'), applications = kind === 'mac' && process.argv.includes('--applications'), FEED = 47811, CONTROL = 47812, OLD = '9.0.0', NEW = '9.0.1', NAME = 'Wadi Update Test', ID = 'com.wadi.update-test';
const work = realpathSync.native(await mkdtemp(join(tmpdir(), 'wadi-update-test-'))), desktop = resolve('apps/desktop');
const file = version => join(work, 'release', version, releaseFiles(version)[{ mac: 'mac', windows: 'windows', 'windows-everyone': 'windows', appimage: 'appimage', deb: 'deb' }[kind]]);
// Control-C, or a closed window: everything is removed all the same.
let stopped = null;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { stopped = new Error(`Stopped by ${signal}`); });
for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});
const pause = async ms => { for (const end = Date.now() + ms; Date.now() < end && !stopped;) await new Promise(done => setTimeout(done, Math.min(250, end - Date.now()))); if (stopped) throw stopped; };
const hash = async path => createHash('sha512').update(await readFile(path)).digest('base64');
const run = (program, args, options) => execFileSync(program, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...options });
async function until(what, attempt, seconds = 60) {
  let last;
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await pause(250)) { try { last = await attempt(); if (last) return last; } catch (error) { last = error; } }
  throw new Error(`Waited ${seconds} s for ${what}. Last: ${last?.message ?? JSON.stringify(last)}`);
}

/** How to install, start and inspect Wadi on each system. `folder` is where it goes. */
const folder = join(work, 'Installed Here');
const windowsFolder = kind === 'windows-everyone' ? join(process.env.ProgramFiles ?? '', NAME) : folder;
const bundle = join(applications ? '/Applications' : folder, `${NAME}.app`);
/** Every file with its size, and every link with where it leads. */
async function listing(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return (await Promise.all(entries.filter(entry => !entry.isDirectory()).map(async entry => {
    const path = join(entry.parentPath, entry.name);
    return `${relative(root, path)} ${entry.isSymbolicLink() ? `-> ${await readlink(path)}` : (await lstat(path)).size}`;
  }))).sort();
}
const systems = {
  mac: {
    exe: join(bundle, `Contents/MacOS/${NAME}`), files: bundle, built: `mac-arm64/${NAME}.app`,
    install: async () => { await rm(bundle, { recursive: true, force: true }); run('ditto', ['-x', '-k', file(OLD), dirname(bundle)]); },
    version: () => run('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', join(bundle, 'Contents/Info.plist')]).trim(),
    // As from the Finder: macOS then judges the app itself, and not the terminal that this runs in.
    ...(applications ? { open: () => run('open', ['-n', bundle]) } : {}),
    // macOS keeps a preferences file for every app that has run.
    uninstall: () => { run('rm', ['-rf', bundle]); run('defaults', ['delete', ID]); run('rm', ['-f', join(homedir(), `Library/Preferences/${ID}.plist`)]); },
    onQuit: true,
  },
  windows: {
    exe: join(windowsFolder, `${NAME}.exe`), files: windowsFolder, built: 'win-unpacked',
    // NSIS wants its folder last and without quotes.
    install: () => run(file(OLD), ['/S', kind === 'windows-everyone' ? '/allusers' : '/currentuser', `/D=${windowsFolder}`], { windowsVerbatimArguments: true }),
    version: () => run('powershell', ['-NoProfile', '-Command', `(Get-Item '${join(windowsFolder, `${NAME}.exe`)}').VersionInfo.ProductVersion`], { stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('.').slice(0, 3).join('.'),
    uninstall: () => run(join(windowsFolder, `Uninstall ${NAME}.exe`), ['/S', kind === 'windows-everyone' ? '/allusers' : '/currentuser']),
    // The runner's user may write anywhere, so a copy for everyone installs on quit there too.
    onQuit: true,
  },
  appimage: {
    // Not the name of the release file, because people rename it.
    exe: join(folder, 'My Wadi.AppImage'),
    install: async () => { await rm(folder, { recursive: true, force: true }); await mkdir(folder); await copyFile(file(OLD), join(folder, 'My Wadi.AppImage')); await chmod(join(folder, 'My Wadi.AppImage'), 0o755); },
    version: async () => { const now = await hash(join(folder, 'My Wadi.AppImage')); for (const version of [OLD, NEW]) if (await hash(file(version)) === now) return version; return 'neither'; },
    onQuit: true,
  },
  deb: {
    exe: `/opt/${NAME}/wadi`, files: `/opt/${NAME}`, built: 'linux-unpacked',
    install: () => run('sudo', ['apt-get', 'install', '-y', '--allow-downgrades', file(OLD)]),
    version: () => run('dpkg-query', ['-W', '-f=${Version}', 'wadi']).trim(),
    uninstall: () => run('sudo', ['dpkg', '-r', 'wadi']),
    onQuit: false,
  },
};
const system = systems[kind === 'windows-everyone' ? 'windows' : kind];
assert.ok(system, 'Say which kind of install to test');

/** The releases. `change` edits the list of files that the app reads. */
let change = text => text;
const feed = createServer(async (request, response) => {
  const path = join(work, 'release', NEW, basename(new URL(request.url, 'http://feed').pathname));
  if (!existsSync(path)) { response.writeHead(404); response.end(); return; }
  if (path.endsWith('.yml')) { response.end(change(await readFile(path, 'utf8'))); return; }
  response.setHeader('Content-Length', (await stat(path)).size); createReadStream(path).pipe(response);
});
/** Fails at once when another program has the port, before minutes of building. */
const listen = async (server, port) => { server.listen(port, '127.0.0.1'); await once(server, 'listening'); };

const pids = new Set();
const ask = async command => { const response = await fetch(`http://127.0.0.1:${CONTROL}/${command}`, { signal: AbortSignal.timeout(20000) }); const text = await response.text(); if (!response.ok) throw new Error(text); return JSON.parse(text); };
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const open = () => system.open ? system.open() : spawn(system.exe, [], { detached: true, stdio: 'ignore' }).unref();
const running = async () => { const status = await until('Wadi to open', () => ask('status')); pids.add(status.pid); return status; };
/** The installer that an update started, on Windows. It works on after Wadi has closed. */
const installer = basename(file(NEW)), installing = () => process.platform === 'win32' && run('tasklist', ['/FI', `IMAGENAME eq ${installer}`, '/FO', 'CSV', '/NH']).includes(installer);
const start = async () => { open(); return running(); };
const gone = pid => until('Wadi to close', () => !alive(pid));
const quit = async ({ pid }) => { await ask('quit'); await gone(pid); };
const ready = async () => {
  await ask('check');
  const update = await until('the update to be ready', async () => { const status = await ask('status'); return ['ready', 'error'].includes(status.update.kind) && status.update; }, 120);
  if (update.kind === 'error') throw new Error(update.message);
  return update;
};
/** Also one that never answered, by the path that no other program has. */
async function stopAll() {
  for (const pid of pids) if (alive(pid)) try { process.kill(pid, 'SIGKILL'); } catch { /* It has just gone. */ }
  if (process.platform === 'win32') try { execFileSync('taskkill', ['/F', '/T', '/IM', installer], { stdio: 'ignore' }); } catch { /* None was left. */ }
  else try { execFileSync('pkill', ['-KILL', '-f', `^${dirname(system.exe)}/`]); } catch { /* None was left. */ }
  for (let i = 0; i < 40 && [...pids].some(alive); i++) await new Promise(done => setTimeout(done, 250));
  pids.clear();
}
/** The new version is there with its links, and nothing of the old one. An AppImage is one file, which `version` compares. */
async function whole() {
  assert.equal(await system.version(), NEW);
  if (!system.files) return;
  const [now, built] = await Promise.all([listing(system.files), listing(join(work, 'release', NEW, system.built))]);
  assert.ok(built.some(line => line.includes(`only-in-${NEW}`)));
  // Windows adds its own way to remove Wadi.
  assert.deepEqual(now.filter(line => !/^(Uninstall .*\.exe|uninstallerIcon\.ico) /.test(line)), built);
}
/** Attempts at the same version are counted, and every part here tries that one again. */
const forget = () => rm(join(work, 'data/Wadi/desktop-settings.json'), { force: true });

async function installedByQuit() {
  if (system.onQuit) await until('the new version', async () => await system.version() === NEW);
  await pause(4000); if (system.onQuit) await whole(); else assert.equal(await system.version(), OLD);
  await assert.rejects(ask('status'), 'Wadi stays closed');
}

const parts = {
  async 'the button installs it and opens Wadi where it was, still signed in'() {
    await quit((await start(), await ask('sign-in'), await ask('status')));
    const status = await start();
    assert.equal(status.version, OLD); assert.equal(status.signedIn, true); assert.equal(status.userData, join(work, 'data', 'Wadi'));
    await ask('settings'); const { path } = await until('the settings', async () => { const next = await ask('status'); return next.path !== '/' && next; });
    assert.equal((await ready()).version, NEW);
    assert.equal(await system.version(), OLD, 'nothing changes while Wadi is open');
    await ask('restart').catch(() => {}); await gone(status.pid);
    const next = await running();
    assert.deepEqual([next.version, next.signedIn, next.exe, next.path, next.mayAsk], [NEW, true, status.exe, path, true]);
    assert.equal(await system.version(), NEW);
    await ask('check'); assert.deepEqual((await ask('status')).update, { kind: 'idle', current: true });
    await quit(next); await pause(2000); await whole();
  },
  async 'a quit installs it and leaves Wadi closed'() {
    const status = await start(); await ready();
    const from = Date.now(); await quit(status); console.log(`  closed in ${Date.now() - from} ms`);
    await installedByQuit();
    await quit(await start());
  },
  async 'someone who keeps editing calls off the restart, and only that'() {
    const status = await start(); await ready(); await ask('unsaved'); await ask('restart'); await pause(3000);
    const still = await ask('status'); assert.deepEqual([still.pid, still.asked, still.update.kind], [status.pid, 1, 'ready']); assert.equal(await system.version(), OLD);
    await ask('discard'); await quit(status);
    await installedByQuit();
  },
  async 'opening Wadi at once after quitting leaves one that works'() {
    const status = await start(); await ready(); await quit(status); open();
    const next = await running(), from = Date.now();
    // On Windows the installer has to find out, and to give up.
    await until('the installer to give up', () => !installing(), 90); console.log(`  no installer after ${Date.now() - from} ms`);
    await pause(process.platform === 'win32' ? 2000 : 10000);
    assert.equal((await ask('status')).pid, next.pid, 'it was not closed again'); assert.equal(await system.version(), next.version);
    console.log(`  it opened ${next.version}`); await quit(next);
  },
  async 'a file with another hash is refused'() {
    change = text => text.replaceAll(/sha512: .{10}/g, 'sha512: AAAAAAAAAA');
    const status = await start(); await assert.rejects(ready(), /Could not download/); await quit(status);
    await pause(2000); assert.equal(await system.version(), OLD);
  },
  async 'an older version is not an update'() {
    change = text => text.replaceAll(NEW, '8.9.9');
    const status = await start(); await ask('check'); assert.deepEqual((await ask('status')).update, { kind: 'idle', current: true }); await quit(status);
    assert.equal(await system.version(), OLD);
  },
};

if (applications && existsSync(bundle)) throw new Error(`${bundle} is already there. Remove it first.`);
try {
  const free = createServer(); await listen(free, CONTROL); free.close();
  await listen(feed, FEED);
  const pnpm = (args, env) => run('pnpm', args, { cwd: desktop, shell: process.platform === 'win32', env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'inherit'] });
  // Nothing answers there, so the app is on its own.
  pnpm(['build'], { WADI_WEB_ORIGIN: 'https://127.0.0.1:9' });
  const target = { mac: ['--mac', 'zip', '--arm64'], appimage: ['--linux', 'AppImage', '--x64'], deb: ['--linux', 'deb', '--x64'] }[kind] ?? ['--win', 'nsis', '--x64'];
  for (const version of [OLD, NEW]) {
    pnpm(['exec', 'electron-builder', '--config', '../../scripts/update-test/builder.cjs', ...target, '--publish', 'never'], { WADI_UPDATE_TEST: JSON.stringify({ version, work, control: CONTROL, feed: `http://127.0.0.1:${FEED}/`, hidden }) });
    console.log(`built ${version}`);
  }
  // Each part starts afresh, so one that fails does not hide what the others find.
  for (const [name, part] of Object.entries(parts)) {
    const from = Date.now(), seconds = () => ((Date.now() - from) / 1000).toFixed(1);
    try {
      change = text => text; await forget(); await system.install(); assert.equal(await system.version(), OLD);
      await part(); console.log(`ok   ${name} (${seconds()} s)`);
    } catch (error) {
      if (stopped) throw stopped;
      process.exitCode = 1;
      const now = async what => { try { return await what(); } catch (problem) { return problem.message; } };
      console.log(`FAIL ${name} (${seconds()} s)\n     ${error.message}\n     installed: ${await now(system.version)}\n     Wadi says: ${JSON.stringify(await now(() => ask('status')))}`);
      if (process.env.GITHUB_ACTIONS) console.log(`::error title=${kind}: ${name}::${error.message.replaceAll('\n', ' ')}`);
    } finally { await stopAll(); }
  }
} catch (error) {
  process.exitCode = 1; console.log(error.message);
} finally {
  await stopAll();
  feed.closeAllConnections(); feed.close();
  try { system.uninstall?.(); } catch { /* It may not have been installed. */ }
  if (process.argv.includes('--keep')) console.log(work); else await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  // The next build must not carry this test's address.
  await rm(join(desktop, 'desktop-config.json'), { force: true });
}
