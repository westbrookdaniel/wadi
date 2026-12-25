import { app, BrowserWindow, ipcMain, protocol, net, shell, safeStorage, session, dialog, Menu, clipboard } from 'electron';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { dirname, join, resolve, extname, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { createApiRequests } from './api-requests.mjs';
import { createMediaService } from './media.mjs';
import { lookSchema, openDesktopSettings } from './desktop-settings.mjs';
import { createUpdates } from './updates.mjs';
import { chooseInstaller } from './installers.mjs';
import { assertTrustedMainFrame, registerCopyStreamLink } from './clipboard.mjs';
import { openPlayerLink } from './player-link.mjs';
import { askBeforeClosing } from './closing.mjs';
import { claimSingleInstance } from './single-instance.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(join(here, '../desktop-config.json'), 'utf8'));
const origin = new URL(config.origin).origin;
const legacyUserData = join(app.getPath('appData'), '@wadi/desktop');
app.setName('Wadi');
if (process.platform === 'linux') {
  app.setDesktopName('wadi.desktop');
  app.commandLine.appendSwitch('class', 'wadi');
}
if (existsSync(legacyUserData)) app.setPath('userData', legacyUserData);
// The lock belongs to the folder chosen above. Nothing before this line may write to it or use the network.
const instance = claimSingleInstance({ app, argv: process.argv, env: process.env });
if (!instance) app.exit(0); // Ends here and now, because Electron is not ready yet.
protocol.registerSchemesAsPrivileged([{ scheme: 'wadi', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
const desktopSettings = await openDesktopSettings(join(app.getPath('userData'), 'desktop-settings.json'));
async function saveStartFullscreen(value) {
  await desktopSettings.save({ startFullscreen: value });
  const item = Menu.getApplicationMenu()?.getMenuItemById('start-fullscreen');
  if (item) item.checked = value;
  if (window && !window.isDestroyed()) window.webContents.send('start-fullscreen-changed', value);
  return value;
}
const fullscreenPreference = () => ({ id: 'start-fullscreen', label: 'Start in Fullscreen', type: 'checkbox', checked: desktopSettings.values.startFullscreen, click: item => { void saveStartFullscreen(item.checked).catch(error => { item.checked = desktopSettings.values.startFullscreen; dialog.showErrorBox('Could not save desktop settings', error.message); }); } });
// The page keeps the size, so the menu asks it for another. The last item is Plus without Shift.
const sizeItem = (label, accelerator, step, hidden) => ({ label, accelerator, visible: !hidden, acceleratorWorksWhenHidden: true, click: () => window?.webContents.send('size-step', step) });
const sizeItems = () => [sizeItem('Actual Size', 'CommandOrControl+0', 0), sizeItem('Zoom In', 'CommandOrControl+Plus', 1), sizeItem('Zoom Out', 'CommandOrControl+-', -1), sizeItem('Zoom In', 'CommandOrControl+=', 1, true)];
let updates;
let window, media, token = null, authServer = null, cancelSignIn = null;
const tokenFile = () => join(app.getPath('userData'), 'session.enc');
async function saveToken(value) {
  if (value && (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text'))) throw new Error('Unlock an OS keyring before signing in. Wadi will not store an unencrypted session.');
  if (value) { await mkdir(app.getPath('userData'), { recursive: true }); await writeFile(tokenFile(), safeStorage.encryptString(value), { mode: 0o600 }); }
  else await rm(tokenFile(), { force: true });
  token = value;
}
async function api(path, options = {}) {
  if (!/^\/api\/[a-z0-9/_%?.=&:+-]+$/i.test(path) || path.includes('..')) throw new Error('Invalid API path');
  const url = new URL(path, origin);
  if (url.origin !== origin) throw new Error('Invalid API origin');
  const method = z.enum(['GET','POST','PUT','DELETE']).parse(options.method ?? 'GET');
  const headers = { 'Content-Type': 'application/json' };
  if (options.profileId) headers['X-Wadi-Profile'] = z.string().max(512).parse(options.profileId);
  const requestToken = token;
  if (requestToken) headers.Authorization = `Bearer ${requestToken}`;
  const body = options.body === undefined ? undefined : JSON.stringify(options.body);
  if (body && body.length > 1024*1024) throw new Error('Request too large');
  // The page forgets the session whatever the answer is, so it must not be back on the next start.
  const signingOut = path === '/api/auth/logout';
  const response = await fetch(url, { method, headers, body, redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(30000), ...(options.signal ? [options.signal] : [])]) })
    .catch(async error => { if (signingOut && requestToken === token) await saveToken(null); throw error; });
  const text = await response.text();
  if (requestToken === token && (response.status === 401 || signingOut || path === '/api/account' && method === 'DELETE' && response.ok)) await saveToken(null);
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { return { status: 503, body: { error: 'Wadi is temporarily unavailable. Please try again.' } }; }
  return { status: response.status, body: data };
}
const apiRequests = createApiRequests(api);
function trusted(event) {
  assertTrustedMainFrame(event, window);
}
const openExternal = url => openPlayerLink(url, {
  ask: async scheme => (await dialog.showMessageBox(window, { type:'question', buttons:['Cancel','Open player'], defaultId:0, cancelId:0, message:`Open this ${scheme} link in another app?` })).response === 1,
  open: value => shell.openExternal(value),
});
async function signIn() {
  cancelSignIn?.(new Error('Sign-in restarted'));
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return new Promise((resolveSignIn, reject) => {
    let finishing = false, settled = false;
    const finish = (error) => { if (settled) return; settled = true; clearTimeout(timer); server.close(); if (authServer === server) { authServer = null; cancelSignIn = null; } error ? reject(error) : resolveSignIn(true); };
    cancelSignIn = finish;
    const server = createServer(async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method !== 'GET' || url.pathname !== '/callback' || url.searchParams.get('state') !== state || finishing) { res.writeHead(400); res.end('Invalid callback'); return; }
      finishing = true;
      try {
        const result = await api('/api/auth/desktop/exchange', { method: 'POST', body: { code: url.searchParams.get('code'), verifier } });
        const credentials = z.object({ token: z.string().min(32) }).parse(result.body);
        if (result.status !== 200) throw new Error('Sign-in failed');
        if (settled) { res.end('This sign-in was restarted. Use the newest browser tab.'); return; }
        await saveToken(credentials.token);
        res.writeHead(303, { Location: new URL('/desktop/connected', origin).href, 'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer', 'Content-Security-Policy': "default-src 'none'" });
        res.end();
        window?.show(); window?.focus(); finish();
      } catch (error) { res.writeHead(400); res.end('Sign-in failed. Return to Wadi and try again.'); finish(error); }
    });
    const timer = setTimeout(() => finish(new Error('Sign-in timed out')), 180000);
    authServer = server;
    server.once('error', finish);
    server.listen(0, '127.0.0.1', () => {
      const url = new URL('/desktop/connect', origin);
      url.searchParams.set('challenge', challenge); url.searchParams.set('state', state); url.searchParams.set('port', String(server.address().port));
      void shell.openExternal(url.href).catch(finish);
    });
  });
}
async function startDesktop() {
if (process.platform === 'darwin') {
  app.dock?.setIcon(join(here, '../resources/icon-mac.png'));
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'Wadi', submenu: [{ role: 'about' }, { label: 'Check for Updates…', click: () => void updates?.checkFromMenu() }, { label: 'Settings…', accelerator: 'Command+,', click: () => { window?.show(); window?.focus(); window?.webContents.send('open-settings'); } }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] }, { role: 'editMenu' }, { label: 'View', submenu: [{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' }, ...sizeItems(), { type: 'separator' }, { role: 'togglefullscreen' }, fullscreenPreference()] }, { role: 'windowMenu' }]));
}

try { if (safeStorage.isEncryptionAvailable()) token = safeStorage.decryptString(await readFile(tokenFile())); } catch { /* First launch or unavailable keyring. */ }
const root = resolve(here, '../dist');
protocol.handle('wadi', async request => {
  const url = new URL(request.url);
  if (url.hostname !== 'app') return new Response('', { status: 403 });
  let path = resolve(root, '.' + decodeURIComponent(url.pathname));
  if (path !== root && !path.startsWith(root + sep)) return new Response('', { status: 403 });
  if (!extname(path)) path = join(root, 'index.html');
  const response = await net.fetch(pathToFileURL(path).href);
  const headers = new Headers(response.headers);
  headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: http: data: blob:; font-src 'self' data:; connect-src 'self' https: http:; media-src 'self' http://127.0.0.1:* blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-src 'none'");
  return new Response(response.body, { status: response.status, headers });
});
session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) =>
  permission === 'fullscreen' && webContents === window?.webContents && details.isMainFrame && requestingOrigin === 'wadi://app');
session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) =>
  callback(permission === 'fullscreen' && webContents === window?.webContents && details.isMainFrame && details.requestingUrl.startsWith('wadi://app/')));
media = await createMediaService({ directory: join(app.getPath('userData'), 'media-cache'), binaries: process.env.WADI_MEDIA_BIN_DIR || (app.isPackaged ? join(process.resourcesPath, 'media-bin') : join(here, '../assets')) });
registerCopyStreamLink({ ipcMain, clipboard, trusted });
for (const [name, handler] of Object.entries({
  'open-page': path => shell.openExternal(new URL(z.enum(['/terms','/privacy']).parse(path), origin).href),
  'app-version': () => app.getVersion(),
  'start-fullscreen-get': () => desktopSettings.values.startFullscreen,
  'start-fullscreen-set': value => saveStartFullscreen(z.boolean().parse(value)),
  'look-set': value => {
    const look = lookSchema.parse(value);
    if (look.size) window.webContents.setZoomFactor(look.size / 100);
    if (look.background) window.setBackgroundColor(look.background);
    return desktopSettings.save(look);
  },
  'update-state': () => updates?.state() ?? { kind: 'idle' },
  'update-check': () => updates.check({ asked: true }),
  'update-download': () => updates.download(),
  'update-restart': () => updates.restart(),
  session: () => Boolean(token),
  'sign-in': signIn,
  api: (path, options) => {
    if (typeof path !== 'string' || path.startsWith('/api/auth/') && !['/api/auth/me','/api/auth/logout'].includes(path)) throw new Error('Use browser sign-in');
    return apiRequests.request(path, options);
  },
  'api-cancel': requestId => apiRequests.cancel(requestId),
  media: (action, payload) => media.command(action, payload),
  external: openExternal,
})) ipcMain.handle(name, (event, ...args) => { trusted(event); return handler(...args); });
// After an update, once, the page and window that it interrupted.
const { reopen } = desktopSettings.values;
if (reopen) await desktopSettings.save({ reopen: undefined }).catch(() => {});
window = new BrowserWindow({ fullscreen: instance.fullscreen() || reopen?.fullscreen || desktopSettings.values.startFullscreen, icon: join(here, '../resources/icon.png'), titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 16 }, width: 1440, height: 900, minWidth: 760, minHeight: 520, backgroundColor: desktopSettings.values.background, autoHideMenuBar:true, webPreferences: { zoomFactor: desktopSettings.values.size / 100, backgroundThrottling:false, preload: join(here,'preload.cjs'), nodeIntegration:false, contextIsolation:true, sandbox:true } });
instance.opened(window);
window.webContents.on('will-navigate', (event, url) => { if (!url.startsWith('wadi://app/')) event.preventDefault(); });
window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
// A page that reloads or crashes cannot stop its own playback session.
window.webContents.on('did-navigate', () => media.stopAll());
let crashes = [];
window.webContents.on('render-process-gone', (_event, { reason }) => {
  media.stopAll();
  if (reason === 'clean-exit' || window.isDestroyed()) return;
  crashes = [...crashes.filter(time => Date.now() - time < 60000), Date.now()];
  // Reloading returns to the same page and saved position. Stop if that only crashes it again.
  if (crashes.length <= 3) window.webContents.reload();
  else dialog.showErrorBox('Wadi keeps closing unexpectedly', 'Restart Wadi. If it happens again, choose another source for this video.');
});
let playing = false;
window.webContents.on('media-started-playing', () => { playing = true; });
for (const name of ['media-paused', 'did-navigate', 'render-process-gone']) window.webContents.on(name, () => { playing = false; });
let finishing = false;
askBeforeClosing({
  app, window,
  ask: () => dialog.showMessageBoxSync(window, { type: 'question', buttons: ['Keep editing', 'Discard'], defaultId: 0, cancelId: 0, noLink: true, message: 'Discard your changes?' }) === 1,
  finish: () => {
    if (finishing) return;
    finishing = true; instance.quitting(); updates?.dispose(); authServer?.close();
    // Whatever will not stop in time is left behind: until this copy has gone, no other can open.
    void Promise.race([Promise.allSettled([apiRequests.dispose(), media.close()]), new Promise(done => setTimeout(done, 5000))]).then(() => updates?.finish()).finally(() => app.exit(0));
  },
});
let closing = false;
window.once('close', () => { closing = true; });
// Closing it stops the loading, which is no failure: quitting is under way, and cleans up.
await window.loadURL(`wadi://app${reopen?.path ?? '/'}`).catch(error => { if (!closing) throw error; });
if (closing) return;
let place;
const updateAttempts = version => desktopSettings.values.updateAttempts?.version === version ? desktopSettings.values.updateAttempts.count : 0;
updates = createUpdates({
  repository: config.releaseRepository, currentVersion: app.getVersion(), enabled: app.isPackaged, home: app.getPath('home'),
  installer: chooseInstaller({ platform: process.platform, arch: process.arch, execPath: process.execPath, resources: process.resourcesPath, env: process.env, folder: join(app.getPath('userData'), 'update'), currentVersion: app.getVersion(), system: process.getSystemVersion() }),
  async loadUpdater() {
    const { autoUpdater } = (await import('electron-updater')).default, [owner, repo] = config.releaseRepository.split('/');
    // Only the update test has a feed of its own, on this computer.
    autoUpdater.setFeedURL(config.updateFeed ? { provider: 'generic', url: config.updateFeed } : { provider: 'github', owner, repo });
    return autoUpdater;
  },
  attempts: updateAttempts,
  remember: (version, reopening) => desktopSettings.save({ updateAttempts: { version, count: updateAttempts(version) + 1 }, ...(reopening ? { reopen: place } : {}) }),
  playing: () => !window.isDestroyed() && (playing || window.webContents.isCurrentlyAudible()),
  notify: state => { if (!window?.isDestroyed()) window.webContents.send('update-state', state); },
  tell: async (message, action) => (await dialog.showMessageBox(window, { type: 'info', message, buttons: action ? [action, 'Later'] : ['OK'], cancelId: action ? 1 : 0, noLink: true })).response === 0,
  openDownload: url => shell.openExternal(url),
  quit() { place = { path: new URL(window.webContents.getURL()).pathname, fullscreen: window.isFullScreen() }; app.quit(); },
  reopen: () => instance.reopen(),
});
app.on('before-quit', () => updates.quitting());
if (process.platform !== 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'Wadi', submenu: [{ label: 'Check for Updates…', click: () => void updates.checkFromMenu() }, { type: 'separator' }, { role: 'quit' }] }, { role: 'editMenu' }, { label: 'View', submenu: [{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' }, ...sizeItems(), { type: 'separator' }, { role: 'togglefullscreen' }, fullscreenPreference()] }]));
app.on('window-all-closed', () => app.quit());

}
void app.whenReady().then(startDesktop).catch(error => { console.error(error); app.exit(1); });
