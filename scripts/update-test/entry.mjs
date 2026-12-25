// Test-only entry: gives Wadi folders of its own, then runs the unchanged main module. Never part of a release.
import { app, dialog, safeStorage } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import updater from 'electron-updater';

const { work, control, feed, hidden } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).updateTest;
const userData = join(work, 'data/Wadi');
mkdirSync(userData, { recursive: true });
app.setPath('appData', join(work, 'data'));
app.setPath('userData', userData);
// Where electron-updater keeps its downloads.
if (process.platform !== 'win32') process.env.HOME = work;
// The releases are on this computer. Wadi itself knows no other feed than GitHub's.
const { autoUpdater } = updater, setFeedURL = autoUpdater.setFeedURL.bind(autoUpdater);
autoUpdater.setFeedURL = () => setFeedURL({ provider: 'generic', url: feed });
// No keychain and no keyring: neither is there to ask on a test machine, and on a real one both belong to someone.
app.commandLine.appendSwitch('use-mock-keychain');
app.commandLine.appendSwitch('password-store', 'basic');
if (process.platform === 'linux') app.whenReady().then(() => safeStorage.setUsePlainTextEncryption(true));

// The question about unsaved work, answered without anyone there.
let discard = false, asked = 0;
dialog.showMessageBoxSync = () => { asked++; return discard ? 1 : 0; };

app.on('browser-window-created', (_event, window) => {
  // Before it is first shown.
  if (hidden) { window.setOpacity(0); window.setFocusable(false); window.setIgnoreMouseEvents(true); }
  // Everything goes through the page's own bridge, as a click would.
  const page = code => window.webContents.executeJavaScript(code), bridge = call => page(`window.wadiDesktop.${call}`);
  const commands = {
    status: async () => ({ version: app.getVersion(), pid: process.pid, exe: process.env.APPIMAGE ?? process.execPath, userData: app.getPath('userData'), signedIn: await bridge('session()'), path: await page('location.pathname'), update: await bridge('updateState()'), asked,
      // Without it, no later update could ask for a password.
      mayAsk: process.platform !== 'linux' || /^NoNewPrivs:\s*0$/m.test(readFileSync('/proc/self/status', 'utf8')) }),
    'sign-in': () => writeFileSync(join(userData, 'session.enc'), safeStorage.encryptString('synthetic-session-of-the-update-test')),
    settings: () => page("location.href = '/settings/device'"),
    check: () => bridge('checkUpdates()'),
    restart: () => bridge('restartToUpdate()'),
    // A page may only object to closing once someone has used it.
    unsaved: () => window.webContents.executeJavaScript("addEventListener('beforeunload', event => event.preventDefault()); true", true),
    discard: () => { discard = true; },
    quit: () => { setTimeout(() => app.quit(), 50); },
  };
  createServer(async (request, response) => {
    try { response.end(JSON.stringify(await commands[request.url.slice(1)]() ?? null)); }
    catch (error) { response.writeHead(500); response.end(error.message); }
  }).listen(control, '127.0.0.1');
});
await import('../src/main.mjs');
