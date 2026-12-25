/**
 * One Wadi for each user-data folder. A second copy would clear the media cache that the first is playing from.
 * Returns null when another copy has the lock, which by then has been asked to show itself.
 */
export function claimSingleInstance({ app, argv, env = {} }) {
  const wantsFullscreen = argv.includes('--fullscreen');
  if (!app.requestSingleInstanceLock({ fullscreen: wantsFullscreen })) return null;
  let window = null, fullscreen = wantsFullscreen, quitting = false, reopening = false;
  // This copy cannot come back, so another starts once it has gone. Asking twice would start two.
  function reopen(full) {
    if (reopening) return;
    reopening = true;
    const args = argv.slice(1).filter(value => value !== '--fullscreen');
    // An AppImage runs from a folder that disappears with it.
    app.relaunch({ args: full ? [...args, '--fullscreen'] : args, ...(env.APPIMAGE ? { execPath: env.APPIMAGE } : {}) });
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
