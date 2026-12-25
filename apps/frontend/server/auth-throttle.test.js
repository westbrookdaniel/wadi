import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { createApp } from './main.js';
import { createDatabase } from './database.js';
import { testDatabase, testInvite } from './test-database.js';
import { authClientIp, authThrottle, knownNetworks } from './auth-throttle.js';

const request = (ip = '192.0.2.1', headers = {}) => ({ socket: { remoteAddress: ip }, headers });
const response = () => ({ headers: {}, set(name, value) { this.headers[name] = value; } });

test('uses trusted ingress only, canonicalizes mapped IPv4 and groups IPv6 /64', () => {
  assert.equal(authClientIp(request('192.0.2.1', { 'x-forwarded-for': '198.51.100.1', 'x-vercel-forwarded-for': '198.51.100.2' }), false), '192.0.2.1');
  assert.equal(authClientIp(request('192.0.2.1', { 'x-vercel-forwarded-for': '198.51.100.2' }), true), '198.51.100.2');
  assert.equal(authClientIp(request('192.0.2.1', { 'x-vercel-forwarded-for': 'bad, 198.51.100.2' }), true), '192.0.2.1');
  assert.equal(authClientIp(request('::ffff:192.0.2.1')), '192.0.2.1');
  assert.equal(authClientIp(request('2001:db8:abcd:0001::12')), authClientIp(request('2001:db8:abcd:1:ffff::99')));
});

const stranger = { has: async () => false };
const outcome = promise => promise.then(() => 'in', error => error.status);
const times = async (count, run) => { const seen = []; for (let i = 0; i < count; i++) seen.push(await run(i)); return seen; };
const count = (seen, value) => seen.filter(item => item === value).length;

test('one network gets ten tries at an email, shared between servers, and all networks a hundred', async t => {
  const database = await testDatabase(t), db = createDatabase(database), other = createDatabase(database);
  t.after(async () => { await db.close(); await other.close(); });
  let time = Date.now();
  const first = authThrottle(db, stranger, { clock: () => time }), second = authThrottle(other, stranger, { clock: () => time });
  const together = await Promise.all(Array.from({ length: 16 }, (_, i) => outcome((i % 2 ? first : second)(request(), response(), i % 2 ? 'Alice@example.com' : 'alice@example.com'))));
  assert.equal(count(together, 'in'), 10); assert.equal(count(together, 429), 6);
  const res = response(); await assert.rejects(first(request(), res, 'alice@example.com'), { status: 429 }); assert.equal(res.headers['Retry-After'], '900');
  time += 899000; await assert.rejects(first(request(), res, 'alice@example.com'), { status: 429 }); assert.equal(res.headers['Retry-After'], '1');
  time += 1000; await first(request(), response(), 'alice@example.com');

  // Eleven are counted by now.
  const spread = await times(100, i => outcome(first(request(`198.51.100.${i % 50}`), response(), 'alice@example.com')));
  assert.equal(count(spread, 'in'), 89); assert.equal(spread.indexOf(429), 89, 'guessing from everywhere runs out');
  await assert.rejects(first(request('203.0.113.9'), res, 'alice@example.com'), { status: 429 }); assert.ok(Number(res.headers['Retry-After']) > 900);
  await first(request('203.0.113.9'), response(), 'bob@example.com');
  time += 3600000; await first(request('203.0.113.9'), response(), 'alice@example.com');

  await db.run('DELETE FROM integration_rate_limits');
  const bounded = authThrottle(db, stranger, { clock: () => time, capacity: 3 });
  await bounded(request(), response(), 'alice@example.com');
  await assert.rejects(bounded(request(), response(), 'another@example.com'), { status: 429 });
  const rows = await db.all('SELECT key FROM integration_rate_limits'); assert.equal(rows.length, 3);
  assert.ok(rows.every(({ key }) => !/alice|192\.0/.test(key)));
});

test('one network gets sixty tries across emails', async t => {
  const db = createDatabase(await testDatabase(t)); t.after(() => db.close());
  const throttle = authThrottle(db, stranger);
  for (let i = 0; i < 60; i++) await throttle(request(), response(), `user${i}@example.com`);
  await assert.rejects(throttle(request(), response(), 'new@example.com'), { status: 429 });
  await throttle(request('192.0.2.2'), response(), 'new@example.com');
});

/** A server as on Vercel, where a header names the network. */
async function onVercel(t, options) {
  const before = process.env.VERCEL; process.env.VERCEL = '1'; t.after(() => { if (before === undefined) delete process.env.VERCEL; else process.env.VERCEL = before; });
  const { app, db } = createApp({ database: await testDatabase(t), publicOrigin: 'https://wadi.example.test', sendVerificationEmail: async () => {}, sendResetCode: async () => {}, passwordHashers: { hash: async () => 'hash', verify: async (_hash, password) => password === 'right-password' }, ...options });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
  await db.run("INSERT INTO users(id,email,password_hash,email_verified_at) VALUES('owner','owner@example.test','hash','2026')");
  const post = async (path, ip, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-vercel-forwarded-for': ip }, body: JSON.stringify(body) })).status;
  const get = async (path, ip, token) => (await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { headers: { Authorization: `Bearer ${token}`, 'x-vercel-forwarded-for': ip } })).status;
  const lines = []; t.mock.method(console, 'error', line => lines.push(JSON.parse(line)));
  return { db, post, get, lines, login: (ip, password = 'wrong-password', email = 'owner@example.test') => post('/auth/login', ip, { email, password }) };
}
const HOME = '203.0.113.7';

test('strangers cannot keep an owner out of a network they signed in from', async t => {
  const { db, post, login } = await onVercel(t);
  assert.equal(await login(HOME, 'right-password'), 200);
  assert.deepEqual((await times(11, () => login('192.0.2.1'))).slice(-2), [401, 429]);
  assert.equal(await login('192.0.2.2', 'right-password'), 200, 'one network alone shuts nobody else out');
  await times(90, i => login(`198.51.100.${i % 9}`));
  assert.equal(await login('198.51.100.200', 'right-password'), 429, 'many together shut out networks that are new');
  assert.equal(await login(HOME, 'right-password'), 200);
  assert.equal(await login(HOME, 'right-password', 'other@example.test'), 401, 'known for this email only');

  // Nor by filling the table, nor by asking for resets.
  await db.run("INSERT INTO integration_rate_limits(key,count,expires_at) SELECT 'auth:'||n,1,'2100' FROM generate_series(1,50000) n");
  assert.equal(await login('198.51.100.201', 'right-password', 'other@example.test'), 429);
  assert.equal(await login(HOME, 'right-password'), 200);
  await times(15, i => post('/auth/password-reset', `198.51.100.${i}`, { email: 'owner@example.test' }));
  assert.equal(await post('/auth/password-reset', '198.51.100.99', { email: 'owner@example.test' }), 429);
  assert.equal(await post('/auth/password-reset', HOME, { email: 'owner@example.test' }), 202);

  // A known network has a tight limit all the same.
  assert.equal((await times(11, () => login(HOME))).at(-1), 429);
  const stored = JSON.stringify(await db.all("SELECT key FROM integration_rate_limits WHERE key NOT LIKE 'auth:%'"));
  assert.ok(!/203\.0|198\.51|owner/.test(stored));
  assert.equal((await db.all("SELECT 1 FROM integration_rate_limits WHERE key LIKE 'network:%'")).length, 2, 'failing makes no network known');
});

test('staying signed in keeps a network known, and failing to note it does not fail signing in', async t => {
  const { db, get, login, lines } = await onVercel(t), known = () => db.all("SELECT key FROM integration_rate_limits WHERE key LIKE 'network:%'");
  await db.run("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES('s','owner',?,?)", createHash('sha256').update('token').digest('hex'), new Date(Date.now() + 20 * 86400000).toISOString());
  assert.equal(await get('/auth/me', HOME, 'token'), 200); assert.equal((await known()).length, 0, 'not on every request');
  await db.run('UPDATE sessions SET expires_at=?', new Date(Date.now() + 86400000).toISOString());
  assert.equal(await get('/auth/me', HOME, 'token'), 200); const [renewed] = await known();
  assert.equal(await login(HOME, 'right-password'), 200); assert.deepEqual(await known(), [renewed], 'the same one that signing in keeps');

  await db.run("DELETE FROM integration_rate_limits"); await db.run("ALTER TABLE integration_rate_limits ADD CHECK (key NOT LIKE 'network:%')");
  assert.equal(await login(HOME, 'right-password'), 200);
  assert.deepEqual(lines.map(line => [line.event, line.error.code]), [['carried on after a fault', '23514']]);
  // Without its limits, signing in is refused rather than left open.
  await db.run('ALTER TABLE integration_rate_limits RENAME TO gone'); assert.equal(await login(HOME, 'right-password'), 500);
});

test('a network is known for 30 days after signing in', async t => {
  const db = createDatabase(await testDatabase(t)); t.after(() => db.close());
  let time = Date.now(); const known = knownNetworks(db, { clock: () => time });
  assert.equal(await known.has(request(), 'a@example.test'), false);
  await known.remember(request(), 'A@example.test'); assert.equal(await known.has(request(), 'a@example.test'), true); assert.equal(await known.has(request('192.0.2.2'), 'a@example.test'), false);
  time += 29 * 86400000; await known.remember(request(), 'a@example.test');
  time += 29 * 86400000; assert.equal(await known.has(request(), 'a@example.test'), true);
  time += 2 * 86400000; assert.equal(await known.has(request(), 'a@example.test'), false);
  await known.remember(request(), 'b@example.test'); assert.equal((await db.all('SELECT 1 FROM integration_rate_limits')).length, 1, 'old ones are removed');
});

test('someone signing up with an email does not make its owner wait', async t => {
  const { db, post } = await onVercel(t), invite = await testInvite(db);
  await db.run("INSERT INTO email_send_limits VALUES('old',1,'2026')");
  const register = (ip, email = 'new@example.test') => post('/auth/register', ip, { email, password: 'right-password', invite });
  assert.equal(await register('192.0.2.1'), 202); assert.equal(await register('192.0.2.1'), 429);
  assert.deepEqual(await db.all('SELECT * FROM email_send_limits'), [], 'what the last release left is removed');
  assert.equal(await register(HOME), 202);
  assert.equal(count(await times(11, i => register('192.0.2.3', `n${i}@example.test`)), 202), 10, 'ten emails an hour from one network');
  // IPv6 hands out addresses by the billion, so a whole /64 counts as one.
  assert.equal(await register('2001:db8::1', 'six@example.test'), 202); assert.equal(await register('2001:db8::2', 'six@example.test'), 429);
});

test('OAuth limits are per visitor, not for everyone behind the host', async t => {
  const { post } = await onVercel(t), register = ip => post('/oauth/register', ip, { client_name: 'App', redirect_uris: ['https://app.example.test/callback'] });
  assert.equal((await times(31, () => register('192.0.2.1'))).at(-1), 429);
  assert.equal(await register('192.0.2.2'), 201);
});

test('an unknown email costs a real password check', async t => {
  const checked = [], { login } = await onVercel(t, { passwordHashers: { hash, verify: async (stored, password) => { checked.push(stored); return stored === 'hash' ? false : verify(stored, password); } } });
  assert.equal(await login(HOME, 'wrong-password', 'nobody@example.test'), 401);
  const settings = value => value.split('$').slice(0, 4);
  assert.deepEqual(settings(checked[0]), settings(await hash('any-password')), 'as slow as the hashes of real accounts');
  assert.equal(await verify(checked[0], 'any-password'), false);
});

test('HTTP login and registration reject before Argon2 and expose Retry-After', async t => {
  let hashes = 0, verifies = 0;
  const { app, db } = createApp({ database: await testDatabase(t), sendVerificationEmail: async () => {}, passwordHashers: { hash: async () => { hashes++; return 'test-hash'; }, verify: async () => { verifies++; return false; } } });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
  await db.run("INSERT INTO users(id,email,password_hash,email_verified_at) VALUES('test','login@example.com','unused',?)", new Date().toISOString());
  const invite = await testInvite(db);
  const post = (route, email, password = 'incorrect-password') => fetch(`http://127.0.0.1:${server.address().port}/api/auth/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, invite }) });
  assert.equal((await post('login', 'invalid', 'short')).status, 400);
  for (let i = 0; i < 10; i++) assert.equal((await post('login', 'LOGIN@example.com')).status, 401);
  const blocked = await post('login', 'login@example.com');
  assert.equal(blocked.status, 429); assert.ok(Number(blocked.headers.get('retry-after')) > 0); assert.equal(verifies, 10);
  assert.equal((await post('register', 'register@example.com')).status, 202);
  const repeated = await post('register', 'REGISTER@example.com');
  assert.equal(repeated.status, 429); assert.equal(hashes, 1); assert.ok(Number(repeated.headers.get('retry-after')) <= 60);
  // Unknown and known accounts consume identical admission budgets.
  for (let i = 0; i < 10; i++) assert.equal((await post('login', 'missing@example.com')).status, 401);
  assert.equal((await post('login', 'missing@example.com')).status, 429);
  assert.equal(verifies, 20);
});
