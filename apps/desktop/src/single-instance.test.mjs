import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claimSingleInstance } from './single-instance.mjs';

function launch({ locked = true, argv = ['wadi'], program } = {}) {
  const calls = [];
  let second;
  const app = {
    requestSingleInstanceLock: data => { calls.push(['lock', data]); return locked; },
    on: (name, listener) => { assert.equal(name, 'second-instance'); second = data => listener({}, [], '/', data); },
    relaunch: options => calls.push(['relaunch', options]),
  };
  const instance = claimSingleInstance({ app, argv, program, launch: (shell, args) => { calls.push(['launch', shell, ...args.slice(3)]); return { unref() {} }; } });
  return { instance, calls, again: data => second(data), listening: () => Boolean(second) };
}
function stubWindow({ minimized = false, destroyed = false } = {}) {
  const calls = [];
  return { calls, isMinimized: () => minimized, isDestroyed: () => destroyed, ...Object.fromEntries(['restore', 'show', 'focus', 'setFullScreen'].map(name => [name, (...args) => { calls.push([name, ...args]); }])) };
}

test('a second copy hands over what it was asked for and does nothing else', () => {
  const { instance, calls, listening } = launch({ locked: false, argv: ['wadi', '--fullscreen'] });
  assert.equal(instance, null);
  assert.deepEqual(calls, [['lock', { fullscreen: true }]]);
  assert.equal(listening(), false);
});
test('another launch brings the open window forward, out of the dock if need be', () => {
  for (const minimized of [false, true]) {
    const { instance, again } = launch(), window = stubWindow({ minimized });
    instance.opened(window);
    again({ fullscreen: false });
    assert.deepEqual(window.calls, [...(minimized ? [['restore']] : []), ['show'], ['focus']]);
  }
});
test('Open Fullscreen makes the open window fullscreen, and a plain launch never takes it out', () => {
  const { instance, again } = launch(), window = stubWindow();
  instance.opened(window);
  again({ fullscreen: true });
  assert.deepEqual(window.calls.at(-1), ['setFullScreen', true]);
  window.calls.length = 0;
  again({ fullscreen: false }); again(undefined);
  assert.ok(window.calls.every(([name]) => name !== 'setFullScreen'));
});
test('a launch while the first is still starting decides how its window opens', () => {
  const { instance, again, calls } = launch();
  assert.equal(instance.fullscreen(), false);
  again({ fullscreen: false });
  assert.equal(instance.fullscreen(), false);
  again({ fullscreen: true }); again({ fullscreen: false });
  assert.equal(instance.fullscreen(), true);
  assert.equal(calls.length, 1, 'nothing is started again');
  assert.equal(launch({ argv: ['wadi', '--fullscreen'] }).instance.fullscreen(), true);
});
test('a launch while the first is quitting opens Wadi once it has gone', () => {
  const quitting = launch({ argv: ['wadi', '.', '--fullscreen'] }), window = stubWindow();
  quitting.instance.opened(window); quitting.instance.quitting();
  quitting.again({ fullscreen: false }); quitting.again({ fullscreen: true });
  assert.deepEqual(quitting.calls.slice(1), [['relaunch', { args: ['.'] }]], 'once, as it was asked for');
  assert.deepEqual(window.calls, []);

  const closed = launch({ program: '/home/viewer/Wadi.AppImage' });
  closed.instance.opened(stubWindow({ destroyed: true }));
  closed.again({ fullscreen: true });
  assert.deepEqual(closed.calls.slice(1), [['launch', '/bin/sh', String(process.pid), '/home/viewer/Wadi.AppImage', '--fullscreen']]);
});
test('a restart opens Wadi once, also when someone opens it meanwhile', () => {
  const { instance, again, calls } = launch({ argv: ['wadi', '--fullscreen'] });
  instance.quitting(); instance.reopen(); again({ fullscreen: false }); instance.reopen();
  assert.deepEqual(calls.slice(1), [['relaunch', { args: [] }]]);
});
test('Wadi opens again on Linux only once the old copy has gone, whatever its name', process.platform === 'win32' ? { skip: 'needs a shell' } : {}, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'wadi-reopen-test-')), image = join(folder, "It's $HOME.AppImage"), result = join(folder, 'result');
  try {
    writeFileSync(image, `#!/bin/sh\nprintf '%s,' "$@" > '${result}.part'; mv '${result}.part' '${result}'\n`, { mode: 0o755 });
    const old = spawn(process.execPath, ['--input-type=module', '-e', `import { claimSingleInstance } from ${JSON.stringify(new URL('./single-instance.mjs', import.meta.url).href)};
      claimSingleInstance({ app: { requestSingleInstanceLock: () => true, on() {} }, argv: ['wadi', 'a b'], program: ${JSON.stringify(image)} }).reopen(); setTimeout(() => {}, 700);`], { stdio: 'inherit' });
    setTimeout(() => assert.equal(existsSync(result), false), 500);
    await once(old, 'exit');
    for (let i = 0; i < 50 && !existsSync(result); i++) await new Promise(done => setTimeout(done, 100));
    assert.equal(readFileSync(result, 'utf8'), 'a b,');
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
