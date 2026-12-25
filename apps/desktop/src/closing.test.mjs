import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { askBeforeClosing } from './closing.mjs';
function setup({ discard = false, minimized = false } = {}) {
  const app = new EventEmitter(), calls = [], call = name => () => { calls.push(name); };
  const window = Object.assign(new EventEmitter(), { webContents: new EventEmitter(), isMinimized: () => minimized, restore: call('restore'), show: call('show'), destroy: call('destroy') });
  askBeforeClosing({ app, window, ask: () => { calls.push('ask'); return discard; }, finish: call('finish') });
  const send = (target, name) => { let prevented = false; target.emit(name, { preventDefault: () => { prevented = true; } }); return prevented; };
  return { app, window, calls, send };
}
test('a page with unsaved work goes only when someone says so', () => {
  for (const discard of [true, false]) {
    const { window, calls, send } = setup({ discard });
    assert.equal(send(window.webContents, 'will-prevent-unload'), discard); assert.deepEqual(calls, ['show', 'ask']);
  }
});
test('the question comes out of the dock with its window', () => {
  const { window, calls, send } = setup({ minimized: true });
  send(window.webContents, 'will-prevent-unload'); assert.deepEqual(calls, ['restore', 'show', 'ask']);
});
test('a page that never answers does not keep the window open, and one that asked does', context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { window, calls, send } = setup();
  send(window, 'close'); send(window.webContents, 'will-prevent-unload'); context.mock.timers.tick(10000);
  assert.deepEqual(calls, ['show', 'ask']);
  send(window, 'close'); window.emit('closed'); context.mock.timers.tick(10000); assert.equal(calls.length, 2);
  send(window, 'close'); context.mock.timers.tick(10000); assert.equal(calls.at(-1), 'destroy');
});
test('quitting is not held up, and cleans up once the window has closed', () => {
  const { app, calls, send } = setup();
  assert.equal(send(app, 'before-quit'), false); assert.deepEqual(calls, []);
  assert.equal(send(app, 'will-quit'), true); assert.deepEqual(calls, ['finish']);
});
