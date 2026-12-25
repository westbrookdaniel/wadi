import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { createApp } from './main.js';
import { digest } from './email-codes.js';
import { changePassword } from './password.js';
import { testDatabase, testInvite } from './test-database.js';

const email = 'owner@example.test', old = 'old-password', next = 'new-password', now = () => new Date().toISOString();
const wrong = code => code === '00000000' ? '11111111' : '00000000';

/** A running server with one verified account. Emails are only collected. */
async function start(t, options = {}) {
  const codes = [], changed = [];
  const runtime = createApp({ database: await testDatabase(t), publicOrigin: 'https://wadi.example.test', sendVerificationEmail: async value => { codes.push(value); }, sendResetCode: async value => { codes.push(value); }, sendPasswordChanged: async value => { changed.push(value); }, ...options });
  const { app, db } = runtime;
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
  await db.run("INSERT INTO users(id,email,password_hash,email_verified_at) VALUES('owner',?,?,?)", email, await hash(old), now());
  const call = async (path, body, token, method = 'POST') => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, headers: response.headers, body: text && JSON.parse(text) };
  };
  return {
    db, codes, changed, call,
    ask: (challenge, address = email) => call('/auth/password-reset', { email: address, challenge }),
    finish: (challenge, code, extra) => call('/auth/password-reset/confirm', { email, challenge, code, password: next, ...extra }),
    login: password => call('/auth/login', { email, password }),
    /** Lets the next request through without waiting for the limits. */
    unthrottle: () => db.run("DELETE FROM integration_rate_limits WHERE key LIKE 'reset:%'"),
  };
}

test('a code sets a new password once, signs in, and keeps the account as it was', async t => {
  const { db, codes, changed, call, ask, finish, login } = await start(t);
  await db.run("UPDATE users SET role='admin'");
  const asked = await ask(undefined, 'OWNER@example.test'); assert.equal(asked.status, 202);
  const { challenge } = asked.body, [{ code }] = codes;
  assert.match(code, /^\d{8}$/); assert.equal(codes[0].email, email);
  const stored = JSON.stringify(await db.all('SELECT * FROM password_resets'));
  for (const secret of [challenge, code, email]) assert.ok(!stored.includes(secret));
  assert.equal((await login(old)).status, 200, 'asking changes nothing');
  assert.equal((await finish(challenge, code, { password: 'short' })).status, 400);
  assert.equal((await finish(challenge, code, { email: 'other@example.test' })).status, 400, 'only for the email it was sent to');
  const done = await finish(challenge, code); assert.equal(done.status, 200);
  assert.deepEqual(changed, [{ email }]);
  const me = await call('/auth/me', undefined, done.body.token, 'GET'); assert.equal(me.status, 200); assert.equal(me.body.role, 'admin');
  assert.equal((await finish(challenge, code, { password: 'third-password' })).status, 400, 'used once');
  assert.equal((await login(old)).status, 401); assert.equal((await login(next)).status, 200);
  assert.equal((await db.all('SELECT id FROM users')).length, 1); assert.equal((await db.all('SELECT id FROM password_resets')).length, 0);
});

test('an unknown email gets the same answers, the same limits and no account', async t => {
  const { db, codes, ask, finish, unthrottle } = await start(t);
  const shape = ({ status, headers, body }) => ({ status, keys: Object.keys(body), error: body.error?.replace(/\d+/, 'N'), headers: [...headers.keys()].filter(key => key !== 'date').sort() });
  const both = async run => { const known = await run(email), unknown = await run('nobody@example.test'); assert.deepEqual(shape(unknown), shape(known)); return { known, unknown }; };
  const asked = await both(address => ask(undefined, address)); assert.equal(asked.known.status, 202);
  assert.equal(asked.known.body.challenge.length, asked.unknown.body.challenge.length);
  assert.equal((await both(address => ask(undefined, address))).known.status, 429);
  assert.equal(codes.length, 1);
  const challenge = { [email]: asked.known.body.challenge, 'nobody@example.test': asked.unknown.body.challenge };
  const bad = wrong(codes[0].code);
  for (let i = 0; i < 6; i++) assert.equal((await both(address => finish(challenge[address], bad, { email: address }))).known.status, 400);
  assert.deepEqual((await db.all('SELECT attempts FROM password_resets')).map(row => row.attempts), [5, 5]);
  // Even the right code for an email without an account does nothing.
  await unthrottle();
  await db.run('UPDATE password_resets SET attempts=0,code_hash=? WHERE user_id IS NULL', digest(challenge['nobody@example.test'] + 'nobody@example.test' + '12345678'));
  assert.equal((await finish(challenge['nobody@example.test'], '12345678', { email: 'nobody@example.test' })).status, 400);
  assert.equal((await db.all('SELECT id FROM users')).length, 1);
});

test('a slow or failing email shows in neither the answer nor its timing, and is logged without details', async t => {
  let release; const held = new Promise(resolve => { release = resolve; });
  const logged = []; t.mock.method(console, 'error', line => logged.push(JSON.parse(line)));
  // How Vercel keeps a function running for work left after the answer.
  const context = Symbol.for('@vercel/request-context'), left = []; globalThis[context] = { get: () => ({ waitUntil: work => left.push(work) }) }; t.after(() => { delete globalThis[context]; });
  const { ask, finish, login, db } = await start(t, {
    sendResetCode: async ({ code }) => { await held; throw new Error(`refused ${email} ${code}`); },
    sendPasswordChanged: async () => { throw new Error(`refused ${email}`); },
  });
  const { status, body: { challenge } } = await ask(); assert.equal(status, 202, 'answered while the email is still being sent');
  release();
  await db.run('UPDATE password_resets SET code_hash=?', digest(challenge + email + '12345678'));
  assert.equal((await finish(challenge, '12345678')).status, 200); assert.equal((await login(next)).status, 200);
  assert.equal(left.length, 2); await Promise.all(left);
  assert.deepEqual(logged.map(({ event, error }) => [event, error.message]), [['password email not sent', 'refused [email] [number]'], ['password email not sent', 'refused [email]']]);
});

test('codes expire, allow five wrong tries, and are replaced by sending again', async t => {
  const { db, codes, ask, finish, unthrottle } = await start(t);
  const { challenge } = (await ask()).body;
  await db.run('UPDATE password_resets SET expires_at=?', now());
  assert.equal((await finish(challenge, codes[0].code)).status, 400);

  await unthrottle(); assert.equal((await ask(challenge)).body.challenge, challenge);
  // At once, so the row lock is what keeps the count.
  const tries = await Promise.all(Array.from({ length: 8 }, () => finish(challenge, wrong(codes[1].code)))); assert.ok(tries.every(value => value.status === 400));
  assert.equal((await db.get('SELECT attempts FROM password_resets')).attempts, 5);
  assert.equal((await finish(challenge, codes[1].code)).status, 400);

  await unthrottle(); await ask(challenge); await unthrottle(); await ask(challenge);
  assert.equal((await db.all('SELECT id FROM password_resets')).length, 1);
  if (codes[2].code !== codes[3].code) assert.equal((await finish(challenge, codes[2].code)).status, 400);
  assert.equal((await finish(challenge, codes[3].code)).status, 200);
});

test('of two attempts at once, with one code or two, only one succeeds', async t => {
  const { db, codes, ask, finish, unthrottle } = await start(t);
  const race = async attempts => assert.deepEqual((await Promise.all(attempts)).map(value => value.status).sort(), [200, 400]);
  const first = (await ask()).body.challenge;
  await race([finish(first, codes[0].code), finish(first, codes[0].code, { password: 'third-password' })]);
  await unthrottle(); const second = (await ask()).body.challenge; await unthrottle(); const third = (await ask()).body.challenge;
  await race([finish(second, codes[1].code), finish(third, codes[2].code)]);
  assert.equal((await db.all('SELECT id FROM sessions')).length, 1);
});

test('someone else asking neither cancels a code nor blocks signing in', async t => {
  const { db, codes, ask, finish, login, unthrottle } = await start(t);
  const { challenge } = (await ask()).body;
  for (let i = 0; i < 3; i++) { await unthrottle(); const theirs = (await ask()).body.challenge; await finish(theirs, wrong(codes.at(-1).code)); }
  assert.equal((await ask()).status, 429);
  await db.run("UPDATE integration_rate_limits SET count=1000 WHERE key LIKE 'reset:%'");
  assert.equal((await login(old)).status, 200);
  await unthrottle();
  assert.equal((await finish(challenge, codes[0].code)).status, 200);
});

test('requests and attempts are limited per email and per network', async t => {
  const before = process.env.VERCEL; process.env.VERCEL = '1'; t.after(() => { if (before === undefined) delete process.env.VERCEL; else process.env.VERCEL = before; });
  const { app, db } = createApp({ database: await testDatabase(t), sendResetCode: async () => {} });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
  const post = (path, ip, body) => fetch(`http://127.0.0.1:${server.address().port}/api/auth/password-reset${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-vercel-forwarded-for': ip }, body: JSON.stringify(body) });
  const minutePassed = () => db.run("DELETE FROM integration_rate_limits WHERE key LIKE 'reset:again:%'");
  const ask = async (ip, address = email) => { await minutePassed(); return (await post('', ip, { email: address })).status; };
  const times = async (count, run) => { const seen = []; for (let i = 0; i < count; i++) seen.push(await run(i)); return seen; };
  assert.equal((await post('', '192.0.2.1', { email })).status, 202);
  const soon = await post('', '192.0.2.1', { email }); assert.equal(soon.status, 429); assert.ok(Number(soon.headers.get('retry-after')) <= 60);
  assert.equal((await post('', '192.0.2.2', { email })).status, 202, 'another network does not wait for this one');
  assert.deepEqual(await times(5, () => ask('192.0.2.1')), [202, 202, 202, 202, 429]);
  assert.deepEqual(await times(5, () => ask('192.0.2.2')), [202, 202, 202, 202, 429]);
  assert.deepEqual(await times(6, i => ask(`192.0.2.${i + 3}`)), [202, 202, 202, 202, 202, 429], 'fifteen for one email');
  assert.deepEqual((await times(16, i => ask('192.0.2.1', `other${i}@example.test`))).filter(status => status === 202).length, 15, 'twenty for one network');
  const attempt = (ip, address) => post('/confirm', ip, { email: address, challenge: 'a'.repeat(43), code: '12345678', password: next }).then(response => response.status);
  assert.deepEqual((await times(16, () => attempt('192.0.2.1', email))).slice(-2), [400, 429]);
  assert.equal(await attempt('192.0.2.2', email), 400, 'the owner can still try elsewhere');
  assert.deepEqual((await times(16, i => attempt('192.0.2.1', `other${i}@example.test`))).slice(-2), [400, 429]);
});

for (const how of ['reset', 'change']) test(`a password ${how} ends everything the old password gave access to`, async t => {
  const { db, codes, call, ask, finish, login } = await start(t);
  const web = (await login(old)).body.token, mine = (await login(old)).body.token, profile = (await db.get('SELECT id FROM profiles')).id;
  const verifier = 'v'.repeat(43), challenge = createHash('sha256').update(verifier).digest('base64url');
  const desktopCode = async () => (await call('/auth/desktop/authorize', { challenge }, web)).body.code;
  const desktop = (await call('/auth/desktop/exchange', { code: await desktopCode(), verifier })).body.token, unusedDesktopCode = await desktopCode();
  const { key } = (await call('/account/integrations', { name: 'Script', profile_id: profile, scope: 'library:read', expires_in_days: 30 }, web)).body;
  const redirect_uri = 'https://app.example.test/callback', { client_id } = (await call('/oauth/register', { client_name: 'App', redirect_uris: [redirect_uri] })).body, resource = 'https://wadi.example.test/api/mcp';
  const consent = async () => new URL((await call('/account/oauth/authorize', { approve: true, profile_id: profile, request: { client_id, redirect_uri, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', resource } }, web)).body.redirect_uri).searchParams.get('code');
  const trade = code => call('/oauth/token', { grant_type: 'authorization_code', client_id, resource, code, redirect_uri, code_verifier: verifier });
  const app = (await trade(await consent())).body, unusedConsent = await consent(); assert.ok(app.access_token);
  // Someone else's access stays.
  await db.run("INSERT INTO users(id,email,password_hash,email_verified_at) VALUES('other','other@example.test','unused',?)", now());
  await db.run("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES('other','other','other','2100')");
  // Left from before the email was verified, holding the old password.
  await db.run("INSERT INTO email_verifications(id,email,password_hash,user_id,code_hash,expires_at,sent_at) SELECT ?,email,password_hash,id,?,'2100','2026' FROM users WHERE id='owner'", digest('p'.repeat(43)), digest('p'.repeat(43) + '12345678'));
  assert.equal((await call('/v1/lists', undefined, key, 'GET')).status, 200); assert.equal((await call('/auth/me', undefined, desktop, 'GET')).status, 200);

  await ask(); const pendingReset = codes[0];
  let kept = mine;
  if (how === 'reset') {
    await db.run("DELETE FROM integration_rate_limits WHERE key LIKE 'reset:%'");
    const second = (await ask()).body.challenge; kept = (await finish(second, codes[1].code)).body.token;
    assert.equal((await call('/auth/me', undefined, mine, 'GET')).status, 401);
  } else assert.equal((await call('/account/password', { currentPassword: old, newPassword: next }, mine)).status, 200);

  assert.equal((await call('/auth/me', undefined, kept, 'GET')).status, 200);
  for (const token of [web, desktop]) assert.equal((await call('/auth/me', undefined, token, 'GET')).status, 401);
  for (const token of [key, app.access_token]) assert.equal((await call('/v1/lists', undefined, token, 'GET')).status, 401);
  assert.equal((await call('/oauth/token', { grant_type: 'refresh_token', client_id, resource, refresh_token: app.refresh_token })).status, 400);
  assert.equal((await trade(unusedConsent)).status, 400);
  assert.equal((await call('/auth/desktop/exchange', { code: unusedDesktopCode, verifier })).status, 401);
  assert.equal((await call('/auth/verify-email', { challenge: 'p'.repeat(43), code: '12345678' })).status, 400);
  assert.ok(pendingReset); assert.equal((await db.all('SELECT id FROM password_resets')).length, 0, 'other reset codes end too');
  assert.deepEqual((await db.all('SELECT user_id FROM sessions ORDER BY user_id')).map(row => row.user_id), ['other', 'owner']);
});

test('access asked for with the old password while it is being changed is refused', async t => {
  let checked; const checking = new Promise(resolve => { checked = resolve; });
  const { db, call, login } = await start(t, { passwordHashers: { hash, verify: async (...values) => { const right = await verify(...values); if (values[1] === old) checked(); return right; } } });
  const token = randomUUID(), verifier = 'v'.repeat(43), challenge = createHash('sha256').update(verifier).digest('base64url');
  await db.run("INSERT INTO profiles(id,user_id,name) VALUES('p','owner','Main')");
  await db.run("INSERT INTO lists(id,user_id,profile_id,name) VALUES('l','owner','p','Saved')");
  await db.run("INSERT INTO sessions(id,user_id,profile_id,token_hash,expires_at) VALUES('s','owner','p',?,'2100')", digest(token));
  await db.run("INSERT INTO desktop_codes(code_hash,user_id,profile_id,challenge,expires_at) VALUES(?,'owner','p',?,'2100')", digest('d'.repeat(43)), challenge);
  const replacement = await hash(next);
  // Two at a time: the pool has three connections and the change holds one.
  const during = async (...requests) => {
    let results;
    await db.transaction(async tx => {
      await tx.get("SELECT id FROM users WHERE id='owner' FOR NO KEY UPDATE");
      results = requests.map(request => request());
      if (requests.includes(signIn)) await checking;
      await new Promise(resolve => setTimeout(resolve, 200));
      await changePassword(tx, 'owner', replacement);
    });
    return (await Promise.all(results)).map(value => value.status);
  };
  const signIn = () => login(old);
  const again = () => db.run("INSERT INTO sessions(id,user_id,profile_id,token_hash,expires_at) VALUES('s','owner','p',?,'2100')", digest(token));
  assert.deepEqual(await during(signIn, () => call('/auth/desktop/exchange', { code: 'd'.repeat(43), verifier })), [401, 401]);
  await again();
  assert.deepEqual(await during(() => call('/auth/desktop/authorize', { challenge }, token), () => call('/account/integrations', { name: 'Script', profile_id: 'p', scope: 'library:read', expires_in_days: 30 }, token)), [401, 401]);
  for (const table of ['sessions', 'desktop_codes', 'integration_grants']) assert.equal((await db.all(`SELECT 1 FROM ${table}`)).length, 0, table);
});

test('an app finishing its connection during a password change neither stops it nor keeps access', async t => {
  const { db, call } = await start(t);
  const verifier = 'v'.repeat(43), challenge = createHash('sha256').update(verifier).digest('base64url');
  const redirect_uri = 'https://app.example.test/callback', resource = 'https://wadi.example.test/api/mcp';
  await db.run("INSERT INTO profiles(id,user_id,name) VALUES('p','owner','Main')");
  await db.run("INSERT INTO integration_clients(id,name,redirect_uris) VALUES('c','App','[]')");
  await db.run("INSERT INTO integration_grants(id,user_id,profile_id,kind,name,scopes,client_id,expires_at) VALUES('g','owner','p','oauth','App','library:read','c','2100')");
  await db.run("INSERT INTO integration_codes(code_hash,grant_id,redirect_uri,challenge,resource,expires_at) VALUES(?,'g',?,?,?,'2100')", digest('code'), redirect_uri, challenge, resource);
  let connecting;
  await db.transaction(async tx => {
    // Where the change is once it has started to end the connection.
    await tx.get("SELECT id FROM integration_grants WHERE id='g' FOR UPDATE");
    connecting = call('/oauth/token', { grant_type: 'authorization_code', client_id: 'c', resource, code: 'code', redirect_uri, code_verifier: verifier });
    await new Promise(resolve => setTimeout(resolve, 200));
    await changePassword(tx, 'owner', 'changed');
  });
  assert.equal((await connecting).status, 400);
  assert.equal((await db.all('SELECT 1 FROM integration_tokens')).length, 0);
});

test('a reset verifies an account that never was, and leaves sign-up to invites', async t => {
  const { db, codes, call, ask, finish, login } = await start(t);
  await db.run('UPDATE users SET email_verified_at=NULL');
  const waiting = await login(old); assert.equal(waiting.status, 202);
  const { challenge } = (await ask()).body;
  assert.equal((await finish(challenge, codes[1].code)).status, 200);
  assert.ok((await db.get('SELECT email_verified_at FROM users')).email_verified_at);
  assert.equal((await call('/auth/verify-email', { challenge: waiting.body.challenge, code: codes[0].code })).status, 400);
  assert.equal((await login(next)).status, 200);

  // A sign-up that is not finished is not an account.
  await db.run("UPDATE users SET role='admin'");
  const invite = await testInvite(db), joining = { email: 'joining@example.test', password: old, invite };
  assert.equal((await call('/auth/register', { ...joining, invite: undefined })).status, 400);
  assert.equal((await call('/auth/register', joining)).status, 202);
  const count = codes.length; assert.equal((await ask(undefined, joining.email)).status, 202); assert.equal(codes.length, count);
  assert.equal(await db.get('SELECT id FROM users WHERE email=?', joining.email), undefined);
});
