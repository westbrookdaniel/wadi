/**
 * Closing the window, reloading it and quitting all ask the page first, as a page with unsaved work says so.
 * Electron would then only stay open, without a word, so the question is asked here.
 */
export function askBeforeClosing({ app, window, ask, finish, limit = 3000 }) {
  // Chromium lets a page that hangs go after a second, but waits for ever for one that has just crashed.
  let overdue;
  window.on('close', () => { clearTimeout(overdue); overdue = setTimeout(() => window.destroy(), limit); });
  window.on('closed', () => clearTimeout(overdue));
  window.webContents.on('will-prevent-unload', event => {
    clearTimeout(overdue);
    // It may be in the dock, and the question with it.
    if (window.isMinimized()) window.restore();
    window.show();
    // Preventing this event is what lets the page go.
    if (ask()) event.preventDefault();
  });
  // Quitting closes the window first, so there is nothing to clean up until it has gone.
  app.on('will-quit', event => { event.preventDefault(); finish(); });
}
