import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { askBeforeClosing } from './closing.mjs';
function setup(discard) {
  const app = new EventEmitter(), webContents = new EventEmitter(), asked = [], finished = [];
  askBeforeClosing({ app, window: { webContents }, ask: () => { asked.push(1); return discard; }, finish: () => finished.push(1) });
  const send = (target, name) => { let prevented = false; target.emit(name, { preventDefault: () => { prevented = true; } }); return prevented; };
  return { app, webContents, asked, finished, send };
}
test('a page with unsaved work goes only when someone says so', () => {
  for (const discard of [true, false]) {
    const { webContents, asked, send } = setup(discard);
    assert.equal(send(webContents, 'will-prevent-unload'), discard); assert.equal(asked.length, 1);
  }
});
test('quitting is not held up, and cleans up once the window has closed', () => {
  const { app, asked, finished, send } = setup(true);
  assert.equal(send(app, 'before-quit'), false); assert.equal(finished.length, 0);
  assert.equal(send(app, 'will-quit'), true); assert.equal(finished.length, 1); assert.equal(asked.length, 0);
});
