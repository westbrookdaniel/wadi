import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createUpdates } from './updates.mjs';
import { newerVersion, releaseFiles, wantedFile } from './release-files.mjs';
const settle = () => new Promise(done => setTimeout(done, 5));
const sha512 = `${'A'.repeat(86)}==`;
const release = (version, change = {}) => ({ version, files: Object.values(releaseFiles(version)).map(url => ({ url, sha512, size: 100, ...change })) });

function setup({ info = release('0.5.0'), automatic = true, onQuit = true, reopens = false, attempts = 0, enabled = true, free = 1e12, answer = true, limit = 1000 } = {}) {
  const calls = [], states = [], call = name => (...args) => { calls.push([name, ...args]); };
  const world = { info, playing: false, checkError: null, downloadError: null, prepareError: null, installError: null, hold: null, holdCheck: null, token: { cancel() {} }, calls, states };
  const updater = Object.assign(new EventEmitter(), {
    async checkForUpdates() { calls.push(['check']); await world.holdCheck; if (world.checkError) throw world.checkError; return { updateInfo: world.info, cancellationToken: world.token }; },
    async downloadUpdate(token) { calls.push(['download']); assert.equal(token, world.token); updater.emit('download-progress', { percent: 40.6 }); await world.hold; if (world.downloadError) throw world.downloadError; return ['/cache/update']; },
  });
  const installer = {
    file: 'mac', manual: 'dmg', automatic, onQuit, reopens, place: '/apps',
    async prepare(update) { calls.push(['prepare', update]); if (world.prepareError) throw world.prepareError; },
    install(options) { calls.push(['install', options.reopen]); if (world.installError) throw world.installError; },
    async tidy() { calls.push(['tidy']); },
  };
  const service = createUpdates({
    repository: 'example/wadi', currentVersion: '0.4.0', enabled, installer, loadUpdater: async () => updater, attempts: () => attempts, remember: async (...args) => call('remember')(...args),
    playing: () => world.playing, notify: state => states.push(state), tell: async (...args) => { call('tell')(...args); return answer; }, openDownload: async url => call('open')(url),
    quit: () => { calls.push(['quit']); service.quitting(); }, reopen: call('reopen'), home: '/home', wait: 1, limit, space: async () => ({ bavail: free, bsize: 1 }),
  });
  const did = name => calls.filter(([other]) => other === name);
  const checked = async options => { await service.check(options); await settle(); return service.state(); };
  return { service, updater, world, calls, states, did, checked };
}

test('an update is downloaded quietly and then only waits', async t => {
  const { service, updater, states, did, checked } = setup(); t.after(service.dispose);
  assert.deepEqual(await checked(), { kind: 'ready', version: '0.5.0' });
  assert.deepEqual(states.map(state => state.kind), ['checking', 'idle', 'downloading', 'downloading', 'ready']);
  assert.equal(states[3].percent, 40);
  assert.deepEqual(did('prepare'), [['prepare', { file: '/cache/update', version: '0.5.0', sha512 }]]);
  for (const name of ['quit', 'tell', 'open', 'install']) assert.deepEqual(did(name), []);
  assert.deepEqual([updater.autoDownload, updater.autoInstallOnAppQuit, updater.allowPrerelease, updater.allowDowngrade], [false, false, false, false]);
  await checked(); assert.equal(did('download').length, 1, 'the same version is not downloaded again');
});
test('nothing is downloaded or installed while something plays', async t => {
  const { service, world, did, checked } = setup(); t.after(service.dispose);
  world.playing = true; for (let i = 0; i < 3; i++) await checked();
  assert.deepEqual(did('download'), []); assert.equal(did('check').length, 3, 'waiting asks nothing of GitHub');
  world.playing = false; await settle(); await settle();
  assert.equal(service.state().kind, 'ready');
  assert.equal(did('check').length, 4, 'one wait, however often it was asked for');
  world.playing = true; service.restart(); assert.deepEqual(did('quit'), []);
  await service.checkFromMenu(); assert.deepEqual(did('tell'), [['tell', 'Wadi 0.5.0 is ready to install when you stop watching.']]);
});
test('a release that is withdrawn after it was downloaded is not installed', async t => {
  const { service, world, did, checked } = setup(); t.after(service.dispose);
  await checked(); world.checkError = new Error('offline'); assert.equal((await checked()).kind, 'ready', 'no answer withdraws nothing');
  world.checkError = null; world.info = release('0.4.0');
  assert.deepEqual(await checked(), { kind: 'idle', current: true });
  service.restart(); service.quitting(); await service.finish();
  for (const name of ['quit', 'install']) assert.deepEqual(did(name), []);
});
test('a request that hangs does not end all updates', async t => {
  const { service, world, checked } = setup({ limit: 20 }); t.after(service.dispose);
  world.holdCheck = new Promise(() => {}); assert.equal((await service.check({ asked: true })).kind, 'error');
  world.holdCheck = null; let stop; world.hold = new Promise((_, reject) => { stop = reject; });
  world.token.cancel = () => stop(new Error('cancelled'));
  await service.check(); assert.equal(service.state().kind, 'downloading');
  await new Promise(done => setTimeout(done, 40)); assert.deepEqual(service.state(), { kind: 'idle' });
  world.hold = null; assert.equal((await checked()).kind, 'ready');
});
test('an ordinary quit installs and stays closed, and the button opens Wadi again', async t => {
  for (const [reopens, restart] of [[false, false], [false, true], [true, false], [true, true]]) {
    const { service, calls, did, checked } = setup({ reopens }); t.after(service.dispose);
    await checked();
    if (restart) service.restart(); else service.quitting();
    await service.finish();
    assert.deepEqual(did('remember'), [['remember', '0.5.0', restart]]);
    assert.deepEqual(did('install'), [['install', restart]]);
    assert.equal(did('reopen').length, restart && !reopens ? 1 : 0);
    if (restart && !reopens) assert.ok(calls.findIndex(([name]) => name === 'reopen') < calls.findIndex(([name]) => name === 'install'));
  }
});
test('a restart that is called off leaves nothing behind', async t => {
  const { service, did, checked } = setup(); t.after(service.dispose);
  await checked(); service.restart(); // Someone keeps editing, so Wadi never gets to finish. Later they quit.
  service.quitting(); await service.finish();
  assert.deepEqual(did('install'), [['install', false]]); assert.deepEqual(did('reopen'), []);
});
test('a copy that needs a password is replaced only by the button', async t => {
  const { service, did, checked } = setup({ onQuit: false }); t.after(service.dispose);
  await checked(); service.quitting(); await service.finish(); assert.deepEqual(did('install'), []);
  service.restart(); await service.finish(); assert.equal(did('install').length, 1);
});
test('a failed install still opens Wadi again when that was asked for', async t => {
  for (const reopens of [false, true]) {
    const { service, world, did, checked } = setup({ reopens }); t.after(service.dispose);
    world.installError = new Error('refused'); await checked(); service.restart(); await service.finish();
    assert.equal(did('reopen').length, 1);
  }
});
test('quitting in the middle of a download installs nothing', async t => {
  let release; const { service, world, did } = setup(); t.after(service.dispose);
  world.hold = new Promise(done => { release = done; });
  await service.check(); await settle(); assert.equal(service.state().kind, 'downloading');
  service.quitting(); await service.finish(); assert.deepEqual(did('install'), []); release();
});
test('a newer release takes the place of one that was ready', async t => {
  const { service, world, did, checked } = setup(); t.after(service.dispose);
  await checked(); world.info = release('0.6.0');
  assert.deepEqual(await checked(), { kind: 'ready', version: '0.6.0' }); assert.equal(did('prepare').length, 2);
});
test('failures are quiet, unless someone asked', async t => {
  for (const [name, error] of [['checkError', new Error('offline')], ['downloadError', Object.assign(new Error('sha512'), { code: 'ERR_CHECKSUM_MISMATCH' })], ['prepareError', new Error('Refused update')]]) {
    const { service, world, checked } = setup(); t.after(service.dispose);
    world[name] = error;
    assert.deepEqual(await checked(), { kind: 'idle' });
    assert.equal((await checked({ asked: true })).kind, 'error');
    assert.deepEqual(await checked(), { kind: 'idle' });
    world[name] = null; assert.equal((await checked()).kind, 'ready');
  }
  const { service, did, checked } = setup({ free: 599 }); t.after(service.dispose);
  assert.equal((await checked({ asked: true })).kind, 'error'); assert.deepEqual(did('download'), []);
});
test('a copy that cannot replace itself, or twice failed to, offers its own installer', async t => {
  for (const options of [{ automatic: false }, { attempts: 2 }]) {
    const { service, states, did, checked } = setup(options); t.after(service.dispose);
    assert.deepEqual(await checked(), { kind: 'available', version: '0.5.0' }); assert.deepEqual(did('download'), []); assert.deepEqual(did('open'), []);
    assert.ok(!(await checked(), states.slice(2)).some(state => state.kind === 'checking'), 'the offer stays while Wadi looks again');
    await service.download();
    assert.deepEqual(did('open'), [['open', 'https://github.com/example/wadi/releases/download/v0.5.0/Wadi-0.5.0-mac-arm64.dmg']]);
  }
  const once = setup({ attempts: 1 }); t.after(once.service.dispose); assert.equal((await once.checked()).kind, 'ready');
});
test('the menu answers, and asks nothing twice', async t => {
  const menu = async (options, change) => { const context = setup(options); t.after(context.service.dispose); Object.assign(context.world, change); await context.service.checkFromMenu(); await settle(); return context; };
  assert.deepEqual((await menu({ info: release('0.4.0') })).did('tell'), [['tell', 'You’re up to date.']]);
  assert.match((await menu({}, { checkError: new Error('offline') })).did('tell')[0][1], /Could not check/);
  assert.deepEqual((await menu()).did('tell'), [['tell', 'Downloading the update.']]);
  assert.match((await menu({}, { playing: true })).did('tell')[0][1], /when you stop watching/);
  assert.equal((await menu({ automatic: false })).did('open').length, 1);
  const ready = setup({ answer: false }); t.after(ready.service.dispose); await ready.checked(); await ready.service.checkFromMenu();
  assert.deepEqual(ready.did('tell'), [['tell', 'Wadi 0.5.0 is ready.', 'Restart to update']]); assert.deepEqual(ready.did('quit'), []);
  const off = await menu({ enabled: false }); assert.equal(off.did('tell').length, 1); assert.deepEqual(off.did('check'), []);
});
test('only the file that this copy needs is taken from a newer release', async t => {
  assert.equal(newerVersion('0.10.0', '0.9.0'), true);
  for (const version of ['0.4.0', '0.3.9', '1.0.0-beta', 'v0.5.0', '', undefined]) assert.equal(newerVersion(version, '0.4.0'), false);
  assert.equal(wantedFile(release('0.5.0'), 'mac').url, 'Wadi-0.5.0-mac-arm64.zip');
  const bad = [undefined, { version: '0.5.0', files: [] }, { version: '0.5.0' }, { version: '0.5.0', files: [null] }, release('0.5.0', { sha512: 'short' }), release('0.5.0', { size: 0 }), release('0.5.0', { url: 'https://example.invalid/Wadi-0.5.0-mac-arm64.zip' }), { ...release('0.5.0'), files: release('0.6.0').files }];
  for (const info of bad) assert.equal(wantedFile(info, 'mac'), null);
  const { service, did, checked } = setup({ info: bad.at(-1) }); t.after(service.dispose);
  assert.equal((await checked({ asked: true })).kind, 'error'); assert.deepEqual(did('download'), []);
  assert.throws(() => createUpdates({ repository: 'example/wadi/../other' }), /repository/);
  // A release of years later, with a file that this version has never heard of.
  const later = release('1.0.0'); later.files.unshift({ url: 'Wadi-1.0.0-mac-riscv.zip', sha512, size: 100 });
  const old = setup({ info: later }); t.after(old.service.dispose);
  assert.equal((await old.checked()).kind, 'ready'); assert.deepEqual(later.files.map(file => file.url), ['Wadi-1.0.0-mac-arm64.zip'], 'the updater can choose no other');
});
