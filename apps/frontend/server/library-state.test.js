import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createApp } from './main.js';
import { testDatabase } from './test-database.js';

test('Continue Watching, list names and error messages', async t => {
  const { app, db } = createApp({ database: await testDatabase(t) });
  const server = createServer(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
  await db.run("INSERT INTO users(id,email,password_hash,email_verified_at) VALUES('u','viewer@example.test','unused','2026-01-01')");
  for (const id of ['p', 'q']) await db.run('INSERT INTO profiles(id,user_id,name) VALUES(?,?,?)', id, 'u', id);
  await db.run("INSERT INTO sessions(id,user_id,profile_id,token_hash,expires_at) VALUES('s','u','p',?,'2099-01-01')", createHash('sha256').update('token').digest('hex'));
  const call = async (method, path, body, profile = 'p') => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json', 'X-Wadi-Profile': profile }, body: body && JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  const film = { media_type: 'movie', media_id: 'film' };
  const progress = position_seconds => call('PUT', '/api/watch-progress', { ...film, position_seconds, duration_seconds: 6000, finish_remaining_seconds: 120 });
  const positions = async profile => (await call('GET', '/api/continue-watching', undefined, profile)).body.items.map(item => item.position_seconds);

  await t.test('a dismissed title keeps its place, stays unwatched and returns when played', async () => {
    await progress(1200);
    await call('PUT', '/api/watch-progress', { ...film, position_seconds: 300, duration_seconds: 6000 }, 'q');
    assert.equal((await call('PUT', '/api/continue-watching/dismissed', { ...film, dismissed: true })).status, 204);
    assert.deepEqual(await positions(), []);
    assert.deepEqual(await positions('q'), [300], 'another profile is untouched');
    const { body } = await call('GET', '/api/watch-state/movie/film');
    assert.deepEqual([body.watched, body.position_seconds], [false, 1200]);
    await call('PUT', '/api/continue-watching/dismissed', { ...film, dismissed: false });
    assert.deepEqual(await positions(), [1200], 'undo');
    await call('PUT', '/api/continue-watching/dismissed', { ...film, dismissed: true });
    await progress(1210);
    assert.deepEqual(await positions(), [1210], 'played again');
  });

  await t.test('unwatched keeps a partial place, restarts a finished title, and undo restores exactly', async () => {
    const watched = (value, extra) => call('PUT', '/api/watch-state', { ...film, watched: value, ...extra });
    await watched(true); await watched(false);
    assert.deepEqual(await positions(), [1210]);
    await progress(5950);
    await watched(false);
    assert.deepEqual(await positions(), []);
    await watched(true); await watched(false, { position_seconds: 5700 });
    assert.deepEqual(await positions(), [5700]);
  });

  await t.test('names clash with readable messages', async () => {
    await call('GET', '/api/lists');
    await call('POST', '/api/lists', { name: 'Horror' });
    const taken = { status: 409, body: { error: 'You already have a list with that name.' } };
    assert.deepEqual(await call('POST', '/api/lists', { name: 'Horror' }), taken);
    assert.deepEqual(await call('POST', '/api/lists', { name: 'saved' }), taken, 'a second Saved could never be removed');
    const { id } = (await call('GET', '/api/lists')).body.items.find(list => list.name === 'Horror');
    assert.deepEqual(await call('PUT', `/api/lists/${id}`, { name: 'SAVED' }), taken);
    assert.deepEqual((await call('POST', '/api/profiles', { name: 'q', avatar_key: 'avatar-1' })).body, { error: 'You already have a profile with that name.' });
    const invalid = await call('POST', '/api/lists', { name: '' });
    assert.equal(invalid.status, 400);
    assert.match(invalid.body.error, /^name: /);
  });
});

test('the dismissed column is added to existing installations and survives a rerun', async t => {
  const { db } = createApp({ database: await testDatabase(t) });
  t.after(() => db.close());
  await db.run('ALTER TABLE watch_states DROP COLUMN dismissed_at');
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await db.run(schema); await db.run(schema);
  assert.deepEqual(await db.all('SELECT dismissed_at FROM watch_states'), []);
});
