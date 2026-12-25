import { statfs } from 'node:fs/promises';
import { acceptable, newerVersion, releaseFiles } from './release-files.mjs';

const HOUR = 60 * 60 * 1000;
/** Electron's requests have no time limit of their own, and one that hangs would end all updates until Wadi opens again. */
const within = (promise, limit) => { let timer; return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('No answer in time')), limit); })]).finally(() => clearTimeout(timer)); };
/**
 * Looks for a release, downloads it quietly and installs it when Wadi closes. Nothing here closes Wadi by itself.
 *
 * States: idle (`current` once a check found nothing newer), checking, downloading, ready, available (only a person
 * can install it) and error, which only a check that someone asked for shows.
 */
export function createUpdates({ repository, currentVersion, enabled, installer, loadUpdater, attempts, remember, playing, notify, tell, openDownload, quit, reopen, home, wait = 5 * 60000, limit = 2 * 60000, space = statfs }) {
  if (!/^[\w-]+\/[\w.-]+$/.test(repository)) throw new Error('Invalid release repository');
  let state = { kind: 'idle' }, checking = null, downloading = null, ready = null, restarting = false, reopening = false, asking = false, waiting = false, tidied, updater, alive = () => {};
  const publish = next => { state = next; notify(next); return next; };
  const timers = new Set();
  const later = (action, delay) => { const timer = setTimeout(() => { timers.delete(timer); action(); }, delay); timer.unref?.(); timers.add(timer); };

  async function start() {
    updater = await loadUpdater();
    Object.assign(updater, { autoDownload: false, autoInstallOnAppQuit: false, allowPrerelease: false, allowDowngrade: false, disableWebInstaller: true, logger: null,
      // Without it, an unpacked AppImage never hears of a release.
      forceDevUpdateConfig: true });
    // Every failure also rejects the call that caused it.
    updater.on('error', () => {});
    updater.on('download-progress', ({ percent }) => { alive(); if (state.kind === 'downloading' && Math.floor(percent) > state.percent) publish({ ...state, percent: Math.floor(percent) }); });
  }
  async function roomFor(size) {
    // The download, a copy for the next one to build on, and the unpacked app.
    for (const folder of [home, installer.place]) { const { bavail, bsize } = await space(folder); if (bavail * bsize < size * 6) throw new Error('Not enough space'); }
  }
  function whenStopped() {
    if (waiting) return;
    waiting = true;
    later(() => { waiting = false; if (playing()) whenStopped(); else void check(); }, wait);
  }
  /** Gives up on a download that has not moved for a while. */
  async function fetchUpdate(token) {
    let timer;
    alive = () => { clearTimeout(timer); timer = setTimeout(() => token.cancel(), limit); };
    alive();
    try { return (await updater.downloadUpdate(token))[0]; }
    finally { clearTimeout(timer); alive = () => {}; }
  }
  async function download(info, token) {
    const { version } = info, wanted = info.files.find(file => file.url === releaseFiles(version)[installer.file]);
    if (playing()) { whenStopped(); return; }
    // A newer download takes the place of the one before it.
    ready = null;
    publish({ kind: 'downloading', version, percent: 0 });
    try {
      await tidied;
      await roomFor(wanted.size);
      const file = await fetchUpdate(token);
      // On a Mac it now offers the file to Squirrel, which is not used here.
      updater.closeServerIfExists?.();
      await installer.prepare({ file, version, sha512: wanted.sha512 });
      ready = version;
      publish({ kind: 'ready', version });
    } catch { publish(asking ? { kind: 'error', message: 'Could not download the update. Please try again.' } : { kind: 'idle' }); }
  }
  async function look() {
    const before = state;
    // What is on offer stays there, unless someone asked.
    if (!ready && (asking || before.kind !== 'available')) publish({ kind: 'checking' });
    try {
      if (!updater) await start();
      const { updateInfo: info, cancellationToken } = await within(updater.checkForUpdates(), limit) ?? {};
      if (!info) throw new Error('No answer');
      // A release that was withdrawn after it was downloaded is not installed either.
      if (!newerVersion(info.version, currentVersion)) { ready = null; return publish({ kind: 'idle', current: true }); }
      if (info.version === ready) return state;
      if (!acceptable(info, currentVersion)) throw new Error('Not a release of Wadi');
      // Trying again and again would not help where it has not worked twice.
      if (!installer.automatic || attempts(info.version) >= 2) return publish({ kind: 'available', version: info.version });
      if (!info.files.some(file => file.url === releaseFiles(info.version)[installer.file])) throw new Error('Not in this release');
      if (!ready) publish({ kind: 'idle' });
      downloading = download(info, cancellationToken).finally(() => { downloading = null; });
    } catch { if (!ready) publish(asking ? { kind: 'error', message: 'Could not check for updates. Please try again.' } : before.kind === 'available' ? before : { kind: 'idle' }); }
    return state;
  }
  /** `asked` is for a check that someone waits for. */
  async function check({ asked = false } = {}) {
    if (!enabled) return state;
    asking ||= asked;
    if (!downloading) await (checking ??= look().finally(() => { checking = null; }));
    // The answer has been given. Whatever still downloads has not.
    if (downloading) void downloading.finally(() => { asking = false; }); else asking = false;
    return state;
  }
  function restart() {
    if (!ready || playing()) return;
    // Quitting says so before this returns, and may still be called off by someone with unsaved work.
    restarting = true; quit(); restarting = false;
  }
  async function openManually() {
    if (state.kind !== 'available') return;
    const { version } = state, base = `https://github.com/${repository}/releases/`;
    await openDownload(installer.manual ? `${base}download/v${version}/${releaseFiles(version)[installer.manual]}` : `${base}latest`);
  }
  if (enabled) {
    tidied = installer.tidy().catch(() => {});
    later(() => void check(), 10000);
    const periodic = setInterval(() => void check(), 6 * HOUR); periodic.unref?.(); timers.add(periodic);
  }
  return {
    state: () => state, check, restart, download: openManually,
    /** The menu, which has no page of its own to answer on. */
    async checkFromMenu() {
      if (!enabled) return tell('Update checks are available in installed Wadi releases.');
      const { kind, version, message } = await check({ asked: true });
      if (kind === 'ready' && playing()) await tell(`Wadi ${version} is ready to install when you stop watching.`);
      else if (kind === 'ready') { if (await tell(`Wadi ${version} is ready.`, 'Restart to update')) restart(); }
      else if (kind === 'available') { if (await tell(`Wadi ${version} is available.`, 'Download update')) await openManually(); }
      else if (message) await tell(message);
      else await tell(kind === 'idle' && state.current ? 'You’re up to date.' : playing() ? 'The update will download when you stop watching.' : 'Downloading the update.');
    },
    /** Called first on every quit, so that one that was called off leaves nothing behind. */
    quitting() { reopening = restarting; },
    /** The last thing before Wadi exits, when its windows and media are gone. */
    async finish() {
      if (!ready || !reopening && !installer.onQuit) return;
      try { await remember(ready, reopening); } catch { /* The update matters more. */ }
      if (reopening && !installer.reopens) reopen();
      try { await installer.install({ updater, reopen: reopening }); }
      catch { if (reopening && installer.reopens) reopen(); }
    },
    dispose() { for (const timer of timers) { clearTimeout(timer); clearInterval(timer); } timers.clear(); },
  };
}
