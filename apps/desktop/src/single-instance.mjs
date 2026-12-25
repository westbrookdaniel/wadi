import { spawn } from 'node:child_process';

/** Starts a program once this one has gone, or after half a minute, whichever comes first. */
const AFTER = 'i=0; while kill -0 "$1" 2>/dev/null && [ $i -lt 300 ]; do sleep 0.1; i=$((i+1)); done; shift; exec "$@"';

/**
 * One Wadi for each user-data folder. A second copy would clear the media cache that the first is playing from.
 * `program` is what to open again in an installed copy on Linux.
 * Returns null when another copy has the lock, which by then has been asked to show itself.
 */
export function claimSingleInstance({ app, argv, program = null, launch = spawn }) {
  const wantsFullscreen = argv.includes('--fullscreen');
  if (!app.requestSingleInstanceLock({ fullscreen: wantsFullscreen })) return null;
  let window = null, fullscreen = wantsFullscreen, quitting = false, reopening = false;
  // This copy cannot come back, so another starts once it has gone. Asking twice would start two.
  function reopen(full) {
    if (reopening) return;
    reopening = true;
    const args = argv.slice(1).filter(value => value !== '--fullscreen');
    if (full) args.push('--fullscreen');
    if (!program) { app.relaunch({ args }); return; }
    // Electron's own helper disappears with the folder that an AppImage runs from. It also takes the right to ask
    // for a password away from whatever it opens, and the next update of a .deb needs that.
    launch('/bin/sh', ['-c', AFTER, 'sh', String(process.pid), program, ...args], { cwd: '/', detached: true, stdio: 'ignore' }).unref();
  }
  app.on('second-instance', (_event, _argv, _directory, request) => {
    const full = request?.fullscreen === true;
    if (quitting || window?.isDestroyed()) { reopen(full); return; }
    // Still starting: the window opens by itself, and only needs to know how.
    if (!window) { fullscreen ||= full; return; }
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    if (full) window.setFullScreen(true);
  });
  return {
    /** Whether this launch, or one made while it was starting, asked for fullscreen. */
    fullscreen: () => fullscreen,
    opened: value => { window = value; },
    quitting: () => { quitting = true; },
    /** Opens Wadi again once this copy has gone. */
    reopen: () => reopen(false),
  };
}
