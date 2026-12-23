import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createApp } from './main.js';
import { testDatabase, testInvite } from './test-database.js';

async function setup(t) {
  let code;
  const { app, db } = createApp({ database: await testDatabase(t), allowPrivateAddons: true, sendVerificationEmail: async message => { code = message.code; } });
  const server = createServer(app); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (path, token, method = 'GET', body, expected = 200) => {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    assert.equal(response.status, expected, path);
    return response.json();
  };
  const invite = await testInvite(db);
  const register = async email => {
    const pending = await request('/api/auth/register', null, 'POST', { email, password: 'test-password', invite }, 202);
    return request('/api/auth/verify-email', null, 'POST', { challenge: pending.challenge, code });
  };
  return { request, register };
}

test('subtitle style is saved per profile, checked for ownership, exported and can go back to unset', async t => {
  const { request, register } = await setup(t);
  const alice = await register('alice@example.com'), bob = await register('bob@example.com');
  const other = await request('/api/profiles', alice.token, 'POST', { name: 'Other' }, 201);
  const path = `/api/profiles/${alice.active_profile_id}/subtitle-style`;
  const style = { subtitle_size: 1.5, subtitle_text_color: '#FFE45C', subtitle_background_color: '#000000', subtitle_background_opacity: 0, subtitle_outline_color: '#000000', subtitle_outline_width: 1.5, subtitle_outline_style: 'shadow', subtitle_font_family: 'serif' };
  await request(path, null, 'GET', undefined, 401);
  await request(path, bob.token, 'GET', undefined, 404);
  await request(path, bob.token, 'PUT', style, 404);
  await request(path, bob.token, 'DELETE', undefined, 404);
  assert.deepEqual(await request(path, alice.token), { style: null });
  assert.deepEqual(await request(path, alice.token, 'PUT', style), { style });
  // A late save still lands on the profile it was made for.
  await request('/api/profiles/select', alice.token, 'POST', { profile_id: other.id });
  await request(path, alice.token, 'PUT', { ...style, subtitle_size: 2 });
  assert.deepEqual(await request(`/api/profiles/${other.id}/subtitle-style`, alice.token), { style: null });
  for (const patch of [{ subtitle_size: 9 }, { subtitle_outline_width: 7 }, { subtitle_background_opacity: 2 }, { playback_speed: 2 }])
    await request(path, alice.token, 'PUT', { ...style, ...patch }, 400);
  const row = (await request('/api/account/export', alice.token)).user_settings.find(item => item.profile_id === alice.active_profile_id);
  assert.equal(JSON.parse(row.subtitle_style_json).subtitle_size, 2);
  assert.deepEqual(await request(path, alice.token, 'DELETE'), { style: null });
  assert.deepEqual(await request(path, alice.token), { style: null });
});

test('the Picture choice is stored with playback settings and older clients can still save without it', async t => {
  const { request, register } = await setup(t);
  const alice = await register('alice@example.com');
  const path = `/api/profiles/${alice.active_profile_id}/playback-settings`;
  assert.equal((await request(path, alice.token, 'PUT', { enabled: true, preset: 'best' })).settings.preset, 'best');
  await request(path, alice.token, 'PUT', { preset: 'huge' }, 400);
  assert.equal((await request(path, alice.token, 'PUT', { enabled: true })).settings.preset, null);
});

test('an addon failure is recorded from real requests only, and cleared by the next answer', async t => {
  const { request, register } = await setup(t);
  let status = 200, manifestStatus = 200;
  const addon = createServer((req, res) => {
    const manifest = req.url.endsWith('/manifest.json');
    res.writeHead(manifest ? manifestStatus : status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(manifest ? { id: 'test', name: 'Test', version: '1', resources: ['stream'], types: ['movie'], catalogs: [] } : { streams: [] }));
  });
  addon.listen(0, '127.0.0.1'); await once(addon, 'listening');
  t.after(() => { addon.closeAllConnections(); addon.close(); });
  const alice = await register('alice@example.com'), bob = await register('bob@example.com');
  const installed = await request('/api/addons/install', alice.token, 'POST', { url: `http://127.0.0.1:${addon.address().port}/secret-key/manifest.json` }, 201);
  const read = async () => (await request('/api/addons', alice.token)).items[0];
  const play = () => request('/api/streams/movie/tt1', alice.token);
  assert.equal((await read()).last_failed_at, null);
  status = 500; await play();
  const failed = await read();
  assert.ok(Date.parse(failed.last_failed_at)); assert.match(failed.last_error, /HTTP 500/); assert.doesNotMatch(failed.last_error, /secret-key/);
  status = 200; await play();
  assert.equal((await read()).last_failed_at, null);
  // "Nothing for this title" is an answer.
  status = 404; await play();
  assert.equal((await read()).last_failed_at, null);
  const check = `/api/addons/${installed.id}/check`;
  await request(check, bob.token, 'POST', {}, 404);
  manifestStatus = 503;
  assert.match((await request(check, alice.token, 'POST', {})).last_error, /HTTP 503/);
  manifestStatus = 200;
  assert.equal((await request(check, alice.token, 'POST', {})).last_failed_at, null);
});
