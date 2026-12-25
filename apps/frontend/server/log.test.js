import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { connect, createServer as createTcpServer } from 'node:net';
import pg from 'pg';
import { createDatabase } from './database.js';
import { databaseCheck } from './health.js';
import { ignoreExpected, logFault } from './log.js';
import { createApp } from './main.js';
import { testDatabase } from './test-database.js';

/** Everything the server prints during a test, one parsed line each. */
function capture(t) {
  const lines = [];
  for (const level of ['log', 'warn', 'error']) t.mock.method(console, level, (...values) => { assert.equal(values.length, 1); assert.ok(!values[0].includes('\n')); lines.push(JSON.parse(values[0])); });
  return lines;
}
/** A running server with one signed-in account, whose token is `token`. */
async function start(t, options) {
  const { app, db } = createApp({ database: await testDatabase(t), publicOrigin: 'https://wadi.example.test', allowPrivateAddons: true, ...options });
  const server = createServer(app).listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
  await db.run("INSERT INTO users(id,email,password_hash,email_verified_at) VALUES('u','planted@example.test','unused','2026')");
  await db.run("INSERT INTO profiles(id,user_id,name) VALUES('p','u','Main')");
  await db.run("INSERT INTO sessions(id,user_id,profile_id,token_hash,expires_at) VALUES('s','u','p',?,'2100')", createHash('sha256').update('token').digest('hex'));
  const call = async (method, path, body, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
    return { status: response.status, id: response.headers.get('x-request-id'), body: await response.json().catch(() => null) };
  };
  return { db, call };
}
const settled = check => new Promise((resolve, reject) => { const until = Date.now() + 5000; const look = () => check() ? resolve() : Date.now() > until ? reject(new Error('Never happened')) : setTimeout(look, 10); look(); });

test('an unexpected error is one line, found by the ID in the answer, without anything private', async t => {
  const lines = capture(t), { db, call } = await start(t);
  // Postgres puts the row in `detail` for the first, and the value in the message for the second.
  await db.run("ALTER TABLE lists ADD CONSTRAINT planted CHECK (name <> 'planted-name-secret')");
  const failed = await call('POST', '/api/lists?key=planted-query-secret', { name: 'planted-name-secret', description: 'planted-body-secret' });
  assert.equal(failed.status, 500); assert.match(failed.id, /^[0-9a-f]{12}$/);
  assert.deepEqual(failed.body, { error: 'Server error', request_id: failed.id });
  const [line] = lines; assert.equal(lines.length, 1);
  assert.ok(Date.parse(line.time)); assert.ok(line.ms >= 0);
  assert.deepEqual([line.level, line.request_id, line.method, line.route, line.status], ['error', failed.id, 'POST', '/api/lists', 500]);
  assert.equal(line.error.code, '23514'); assert.equal(line.error.message, 'new row for relation "lists" violates check constraint "planted"');
  assert.match(line.error.stack, /^at .*\n[^]*server\/main\.js:\d+:\d+/);

  await db.run('ALTER TABLE lists ALTER COLUMN description TYPE integer USING NULL');
  assert.equal((await call('POST', '/api/lists', { name: 'Films', description: 'planted "quoted" value' })).status, 500);
  assert.equal(lines[1].error.message, 'invalid input syntax for type integer: "…"');
  assert.notEqual(lines[1].request_id, lines[0].request_id);
  assert.doesNotMatch(JSON.stringify(lines), /planted[ -]|quoted|example\.test|Bearer/);

  // What the caller got wrong is not a fault, and still has an ID.
  for (const [method, path, body, status] of [['POST', '/api/lists', {}, 400], ['GET', '/api/lists/planted-id/items', undefined, 404]]) { const answer = await call(method, path, body); assert.equal(answer.status, status); assert.ok(answer.id); assert.equal(answer.body.request_id, undefined); }
  assert.equal(lines.length, 2);
});

test('secrets in any part of an error stay out of the log', t => {
  const lines = capture(t), secrets = ['someone@example.test', 'https://addon.example.test/planted-key/manifest.json?token=planted', 'stremio://addon.example.test/planted', 'wadi_at_dGhpcyBpcyBhIHRva2VuIDEyMzQ1Njc4OTA', '48215937', 'ABCD-2345-EFGH-6789', 'ABCDEFGHJKMNPQRS', '"planted"'];
  for (const secret of secrets) {
    const error = Object.assign(new Error(`Refused ${secret} for\n    at ${secret}`), { detail: secret, body: secret, input: secret, client: secret, config: { headers: secret }, code: secret, name: secret, cause: new Error(secret) });
    logFault(error); logFault(Object.assign(new Error('Fixed'), { stack: `Error: Fixed\n    ${secret}\n    at run (/var/task/server/main.js:1:2)` })); logFault(secret);
  }
  const text = JSON.stringify(lines);
  for (const secret of secrets) for (const part of [secret, JSON.stringify(secret).slice(1, -1)]) assert.ok(!text.includes(part), `${part} was logged`);
  assert.ok(!/planted|someone/.test(text));
  assert.equal(lines[1].error.stack, 'at run (/var/task/server/main.js:1:2)');
  for (const run of [() => JSON.parse('planted'), () => createHash('planted-planted-1'), () => new URL('planted')]) try { run(); } catch (error) { logFault(error); }
  assert.ok(!JSON.stringify(lines).includes('planted')); assert.equal(lines.at(-1).error.message, 'Invalid URL');
  for (const long of ['x'.repeat(1e6), `${'word '.repeat(399)}planted@example.test`, `Bad "${'planted '.repeat(1000)}"`]) { const from = performance.now(); logFault(new Error(long)); assert.ok(performance.now() - from < 200); assert.ok(!JSON.stringify(lines.at(-1)).includes('planted')); }
  logFault(new TypeError("Cannot read properties of undefined (reading 'episodes')")); assert.match(lines.at(-1).error.message, /reading 'episodes'/, 'and what helps stays');
});

test('failing addons are not faults, and faults behind an ignored failure are', async t => {
  const lines = capture(t), { db, call } = await start(t);
  const addon = createServer((_req, res) => { res.writeHead(500); res.end('planted'); }).listen(0, '127.0.0.1'); await once(addon, 'listening');
  t.after(() => { addon.closeAllConnections(); addon.close(); });
  const url = `http://127.0.0.1:${addon.address().port}/planted-key/manifest.json`;
  await db.run("INSERT INTO addons(id,user_id,source_url,transport,manifest_json) VALUES('a','u',?,'http',?)", url, JSON.stringify({ id: 'a', name: 'A', version: '1', resources: ['meta', 'stream'], types: ['movie', 'series'] }));
  assert.equal((await call('POST', '/api/addons/preview', { url })).status, 502);
  for (const path of ['/api/streams/movie/one', '/api/episodes/series/one']) assert.equal((await call('GET', path)).status, 200);
  assert.deepEqual(lines, []);

  await db.run('ALTER TABLE addons RENAME COLUMN last_failed_at TO gone');
  await db.run('UPDATE addons SET last_error=NULL');
  const answer = await call('GET', '/api/streams/movie/one'); assert.equal(answer.status, 200);
  assert.deepEqual(lines.map(line => [line.event, line.request_id, line.route, line.error.code]), [['carried on after a fault', answer.id, '/api/streams/:type/:id', '42703']]);
  assert.equal(ignoreExpected(Object.assign(new Error(), { code: '23503' })), null); assert.equal(lines.length, 1);
});

test('OAuth, connected apps and email say when something breaks', async t => {
  const lines = capture(t), { db, call } = await start(t, { sendResetCode: async () => {}, sendVerificationEmail: async () => { throw new DOMException('Timed out', 'TimeoutError'); } });
  const { body: { key } } = await call('POST', '/api/account/integrations', { name: 'Script', profile_id: 'p', scope: 'library:read', expires_in_days: 1 });
  // A number as code once broke the error handler itself.
  await db.run("UPDATE users SET role='admin'"); await db.run("INSERT INTO invites(id,code,user_id) VALUES('i','0000000000000000','u')");
  const signUp = await call('POST', '/api/auth/register', { email: 'new@example.test', password: 'planted-password', invite: '0000000000000000' });
  assert.equal(signUp.status, 500); assert.equal(signUp.body.request_id, signUp.id); assert.equal(lines[0].error.name, 'TimeoutError');

  await db.run('ALTER TABLE lists RENAME TO gone');
  const tool = await call('POST', '/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_lists', arguments: {} } }, { Authorization: `Bearer ${key}`, Accept: 'application/json, text/event-stream' });
  assert.equal(tool.body.result.isError, true); assert.deepEqual([lines[1].event, lines[1].request_id, lines[1].error.code], ['tool failed', tool.id, '42P01']);
  await db.run('ALTER TABLE integration_clients RENAME TO gone_clients');
  const oauth = await call('POST', '/api/oauth/register', { client_name: 'planted', redirect_uris: ['https://app.example.test/planted'] });
  assert.equal(oauth.status, 500); assert.deepEqual(oauth.body, { request_id: oauth.id, error: 'server_error', error_description: 'Request could not be completed.' });
  assert.deepEqual([lines.at(-1).route, lines.at(-1).request_id, lines.at(-1).error.code], ['/api/oauth/register', oauth.id, '42P01']);
  assert.doesNotMatch(JSON.stringify(lines), /planted|example\.test/);
});

test('a slow request is one line, at most once a minute for its route', async t => {
  const lines = capture(t), { db, call } = await start(t, { slowMs: 150 });
  await call('GET', '/api/profiles'); assert.deepEqual(lines, []);
  const slowly = () => db.transaction(async tx => { await tx.run('LOCK TABLE lists'); const answer = call('GET', '/api/lists?key=planted'); await new Promise(resolve => setTimeout(resolve, 250)); return { answer }; });
  const { answer } = await slowly(), { id, status } = await answer; assert.equal(status, 200);
  await settled(() => lines.length);
  const { time, ms, ...line } = lines[0]; assert.ok(time); assert.ok(ms >= 150);
  assert.deepEqual(line, { level: 'warn', event: 'slow request', request_id: id, method: 'GET', route: '/api/lists', status: 200 });
  await (await slowly()).answer; assert.equal(lines.length, 1);
});

/** A database whose connections the test can find and end. */
async function killable(t, limits) {
  const url = new URL(await testDatabase(t)), name = `kill_${process.pid}_${Math.random().toString(36).slice(2)}`;
  url.searchParams.set('application_name', name);
  const db = createDatabase(url.href, limits), admin = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await admin.connect(); t.after(async () => { await admin.end(); await db.close(); });
  const kill = async () => (await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name=$1', [name])).rowCount;
  return { db, kill };
}

test('losing a connection, idle or in a transaction, is logged or reported and never ends the server', async t => {
  const lines = capture(t), { db, kill } = await killable(t);
  await db.get('SELECT 1'); assert.equal(await kill(), 1);
  await settled(() => lines.length);
  assert.deepEqual([lines[0].event, lines[0].error.code, lines[0].request_id], ['idle database connection lost', '57P01', undefined]);
  assert.equal((await db.get('SELECT 1 AS one')).one, 1, 'and the next query has a new one');

  await assert.rejects(db.transaction(async tx => { await tx.get('SELECT 1'); await kill(); await new Promise(resolve => setTimeout(resolve, 100)); await tx.get('SELECT 1'); }));
  await assert.rejects(db.transaction(async () => { throw new Error('The first error'); }), /The first error/);
  await assert.rejects(db.transaction(async () => { await kill(); throw new Error('The first error'); }), /The first error/);
  assert.equal((await db.get('SELECT 1 AS one')).one, 1);
});

test('statements that never end are stopped, and leave a working pool', async t => {
  const usual = createDatabase(await testDatabase(t)); t.after(() => usual.close());
  assert.deepEqual([(await usual.get('SHOW statement_timeout')).statement_timeout, (await usual.get('SHOW idle_in_transaction_session_timeout')).idle_in_transaction_session_timeout], ['15s', '30s']);
  const { db } = await killable(t, { max: 1, statement_timeout: 100, query_timeout: 5000 });
  await assert.rejects(db.get('SELECT pg_sleep(5)'), { code: '57014' });
  await assert.rejects(db.transaction(tx => tx.get('SELECT pg_sleep(5)')), { code: '57014' });
  assert.equal((await db.get('SELECT 1 AS one')).one, 1);
  // As when the server has gone silent.
  const { db: silent } = await killable(t, { max: 1, statement_timeout: 0, query_timeout: 100 });
  await assert.rejects(silent.transaction(tx => tx.get('SELECT pg_sleep(1)')), /Query read timeout/);
  assert.equal((await silent.get('SELECT 1 AS one')).one, 1);
});

test('a transaction on a silent connection fails soon after its first timeout', async t => {
  const target = new URL(await testDatabase(t)), { port, hostname } = target, sockets = []; let quiet = false;
  const between = createTcpServer(near => {
    const far = connect(Number(port || 5432), hostname); sockets.push(near, far);
    for (const [from, to] of [[near, far], [far, near]]) from.on('data', data => quiet || to.write(data)).on('error', () => {}).on('close', () => to.destroy());
  }).listen(0, '127.0.0.1'); await once(between, 'listening');
  t.after(() => { for (const socket of sockets) socket.destroy(); between.close(); });
  target.host = `127.0.0.1:${between.address().port}`;
  const db = createDatabase(target.href, { query_timeout: 2500 }); t.after(() => db.close());
  const from = performance.now();
  await assert.rejects(db.transaction(async tx => { await tx.get('SELECT 1'); quiet = true; await tx.get('SELECT 1'); }), /Query read timeout/);
  assert.ok(performance.now() - from < 4500, 'undoing it does not wait as long again');
  quiet = false; assert.equal((await db.get('SELECT 1 AS one')).one, 1);
});

test('the health check asks the database, rarely, and gives up soon', async t => {
  const lines = capture(t), { call } = await start(t);
  const well = await call('GET', '/api/health'); assert.equal(well.status, 200); assert.deepEqual(well.body, { ok: true });
  const { app, db } = createApp({ database: 'postgresql://planted-user:planted-password@127.0.0.1:1/planted' }), server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
  const down = await fetch(`http://127.0.0.1:${server.address().port}/api/health`); assert.equal(down.status, 503); assert.deepEqual(await down.json(), { ok: false });
  assert.deepEqual(lines.map(line => [line.event, line.error.code]), [['health check failed', 'ECONNREFUSED']]); assert.doesNotMatch(JSON.stringify(lines), /planted/);

  let asked = 0, answer;
  const check = databaseCheck({ get: () => { asked++; return new Promise(resolve => { answer = resolve; }); } }, { timeoutMs: 30, keepMs: 60 });
  assert.deepEqual(await Promise.all([check(), check(), check()]), [false, false, false]); assert.equal(await check(), false);
  assert.equal(asked, 1, 'one question however many ask');
  answer(); await new Promise(resolve => setImmediate(resolve)); assert.equal(await check(), true); assert.equal(asked, 1);
  await new Promise(resolve => setTimeout(resolve, 80)); assert.equal(await check(), false); assert.equal(asked, 2);
});
