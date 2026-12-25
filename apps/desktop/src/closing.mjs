/**
 * Closing the window, reloading it and quitting all ask the page first, as a page with unsaved work says so.
 * Electron would then only stay open, without a word, so the question is asked here.
 */
export function askBeforeClosing({ app, window, ask, finish }) {
  // Preventing this event is what lets the page go. A page that hangs is let go by Chromium after a second.
  window.webContents.on('will-prevent-unload', event => { if (ask()) event.preventDefault(); });
  // Quitting closes the window first, so there is nothing to clean up until it has gone.
  app.on('will-quit', event => { event.preventDefault(); finish(); });
}
