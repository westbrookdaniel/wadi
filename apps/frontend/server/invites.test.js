import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { createApp } from './main.js';
import { createDatabase } from './database.js';
import { testDatabase } from './test-database.js';

const ADMIN = 'admin@example.com', password = 'test-password';
const passwordHashers = { hash: async () => 'test-hash', verify: async () => true };

/** Starts a copy of the app. Another with the same database can stand in for a second server or another setting. */
async function start(t, options = {}, database = undefined) {
  database ??= await testDatabase(t);
  const mail = [];
  const { app, db } = createApp({ database, publicOrigin: 'https://wadi.example', passwordHashers, sendVerificationEmail: async value => { mail.push(value); }, ...options });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
  const request = async (method, path, body, token) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: text.startsWith('{') ? JSON.parse(text) : text };
  };
  const addUser = async (email, name = 'Sam', verified = true) => {
    const id = randomUUID();
    await db.run('INSERT INTO users(id,email,password_hash,email_verified_at,role) VALUES(?,?,?,?,?)', id, email, 'test-hash', verified ? new Date().toISOString() : null, email === ADMIN ? 'admin' : 'member');
    await db.run('INSERT INTO profiles(id,user_id,name) VALUES(?,?,?)', randomUUID(), id, name);
    return verified ? (await request('POST', '/auth/login', { email, password })).body.token : null;
  };
  const invite = async (token, input = {}) => {
    const made = await request('POST', '/admin/invites', { allowed: null, max_joins: null, expires_in_days: 7, ...input }, token);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return made.body;
  };
  const register = (email, invite) => request('POST', '/auth/register', { email, password, invite });
  const verify = (pending, email) => request('POST', '/auth/verify-email', { challenge: pending.body.challenge, code: mail.findLast(item => item.email === email.toLowerCase())?.code ?? '00000000' });
  const join = async (email, url) => { const pending = await register(email, url); return pending.status === 202 ? verify(pending, email) : pending; };
  const users = async () => (await db.all('SELECT email FROM users ORDER BY email')).map(user => user.email);
  return { database, db, mail, request, addUser, invite, register, verify, join, users };
}
/** Holds a lock until every task is waiting for it, or its server is out of connections, so they are certain to overlap. */
async function overlap(t, database, lock, tasks) {
  const holder = createDatabase(database);
  t.after(() => holder.close());
  const { started } = await holder.transaction(async tx => {
    await lock(tx);
    const started = Promise.all(tasks.map(task => task()));
    const waiting = async () => Number((await holder.get("SELECT count(*) AS count FROM pg_stat_activity WHERE wait_event_type='Lock' AND state='active' AND (query LIKE '%invites%' OR query LIKE '%users%') AND pid<>pg_backend_pid()")).count);
    const deadline = Date.now() + 5000;
    while (await waiting() < Math.min(tasks.length, 5)) { assert.ok(Date.now() < deadline, 'the requests never overlapped'); await new Promise(resolve => setTimeout(resolve, 20)); }
    return { started };
  });
  return started;
}
const refused = { error: 'You need a working invite to join. Ask for a new link.', code: 'INVITE_INVALID' };
const wrongEmail = { error: 'This invite is for a different email. Use the one that was invited.', code: 'INVITE_EMAIL' };

test('the first account of an empty database needs no invite and becomes the admin, once', async t => {
  const { request, register, verify, join, addUser, users, mail, db } = await start(t);
  const role = async email => (await db.get('SELECT role FROM users WHERE email=?', email))?.role;
  assert.deepEqual((await request('GET', '/auth/signup')).body, { invite_required: false });
  assert.deepEqual(await request('POST', '/auth/invite', { code: 'K7QF-2M9X-AB3D-H4TN' }), { status: 400, body: refused });
  const pending = await register('first@example.com');
  assert.equal(pending.status, 202); assert.deepEqual(await users(), [], 'only a verified email makes the account');
  const first = await verify(pending, 'first@example.com');
  assert.equal(first.status, 200); assert.equal(await role('first@example.com'), 'admin');
  assert.equal((await request('GET', '/auth/me', undefined, first.body.token)).body.role, 'admin');

  // Not again: neither with an admin, nor when the only admin is removed.
  mail.length = 0;
  assert.deepEqual((await request('GET', '/auth/signup')).body, { invite_required: true });
  assert.deepEqual(await register('second@example.com'), { status: 400, body: refused });
  await db.run("UPDATE users SET role='member'");
  assert.deepEqual(await register('second@example.com'), { status: 400, body: refused });
  await db.run('DELETE FROM users');
  await addUser('unfinished@example.com', 'Old', false);
  assert.deepEqual((await request('GET', '/auth/signup')).body, { invite_required: true });
  assert.deepEqual(await register('second@example.com'), { status: 400, body: refused }, 'an unverified account counts too');
  assert.equal(mail.length, 0);
  await db.run('DELETE FROM users');
  assert.equal((await join('second@example.com', 'any text')).status, 200); assert.equal(await role('second@example.com'), 'admin');
});

test('only one of several simultaneous first sign-ups gets through', async t => {
  const first = await start(t), second = await start(t, {}, first.database), people = [];
  for (let index = 0; index < 5; index++) {
    const app = index % 2 ? first : second, email = `first${index}@example.com`;
    people.push({ app, email, pending: await app.register(email) });
  }
  assert.ok(people.every(({ pending }) => pending.status === 202));
  const answers = await overlap(t, first.database, tx => tx.run('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE'), people.map(({ app, email, pending }) => () => app.verify(pending, email)));
  assert.equal(answers.filter(answer => answer.status === 200).length, 1);
  for (const answer of answers.filter(answer => answer.status !== 200)) assert.deepEqual(answer, { status: 400, body: refused });
  assert.deepEqual((await first.db.all('SELECT role FROM users')), [{ role: 'admin' }]);
});

test('a sign-up begun without an invite stops once another account exists', async t => {
  const { register, verify, addUser, users } = await start(t);
  const pending = await register('early@example.com');
  await addUser('viewer@example.com', 'Lee');
  assert.deepEqual(await verify(pending, 'early@example.com'), { status: 400, body: refused });
  assert.deepEqual(await users(), ['viewer@example.com']);
});

test('sign-up needs an invite; a link or a typed code makes the account after the email code', async t => {
  const { request, addUser, invite, register, join, users, mail, db } = await start(t);
  const token = await addUser(ADMIN);
  assert.deepEqual((await request('GET', '/auth/signup')).body, { invite_required: true });
  for (const value of [undefined, null, '', 7, {}, 'x'.repeat(5000), 'nul\u0000', 'https://wadi.example/invite/']) assert.deepEqual(await register('new@example.com', value), { status: 400, body: refused });
  assert.equal(mail.length, 0);
  assert.equal((await db.all('SELECT id FROM email_verifications')).length, 0);

  const made = await invite(token);
  assert.match(made.url, /^https:\/\/wadi\.example\/invite\/([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/);
  const code = made.url.split('/').at(-1);
  // Corrected at once: the refusals above did not use up the one attempt a minute for this email.
  const pending = await register('New@Example.com', made.url);
  assert.equal(pending.status, 202);
  assert.deepEqual(await users(), [ADMIN], 'no account before the email code');
  assert.equal((await request('GET', '/admin/invites', undefined, token)).body.items[0].joined, 0, 'asking for a code does not count');
  assert.equal((await request('POST', '/auth/verify-email', { challenge: pending.body.challenge, code: mail[0].code })).status, 200);
  const spellings = [`${made.url}?from=chat#top`, code.toLowerCase(), ` ${code.replaceAll('-', ' ')} `, code.replaceAll('0', 'o').replaceAll('1', 'l')];
  for (const [index, spelling] of spellings.entries()) assert.equal((await join(`typed${index}@example.com`, spelling)).status, 200, spelling);
  assert.equal((await request('GET', '/admin/invites', undefined, token)).body.items[0].joined, 5);
});

test('every kind of bad code gets the same answer, and a good one shows only a name', async t => {
  const { request, addUser, invite, register, join, mail, db } = await start(t);
  const token = await addUser(ADMIN), codes = {};
  for (const kind of ['used', 'ended', 'off', 'removed admin']) codes[kind] = await invite(token, { max_joins: 1, allowed: kind === 'ended' ? ['secret@example.org'] : null });
  assert.equal((await join('first@example.com', codes.used.url)).status, 200);
  await db.run('UPDATE invites SET expires_at=? WHERE id=?', new Date(Date.now() - 1000).toISOString(), codes.ended.id);
  assert.equal((await request('DELETE', `/admin/invites/${codes.off.id}`, undefined, token)).status, 204);
  const bad = { unknown: 'K7QF-2M9X-AB3D-H4TN', used: codes.used.url, ended: codes.ended.url, off: codes.off.url };
  mail.length = 0;
  for (const [kind, code] of Object.entries(bad)) {
    assert.deepEqual(await request('POST', '/auth/invite', { code }), { status: 400, body: refused }, kind);
    assert.deepEqual(await register('second@example.net', code), { status: 400, body: refused }, kind);
    // Nor does it tell whether the email has an account.
    assert.deepEqual(await register('first@example.com', code), { status: 400, body: refused }, kind);
  }
  assert.equal(mail.length, 0);
  await db.run("UPDATE users SET role='member' WHERE email=?", ADMIN);
  assert.deepEqual(await request('POST', '/auth/invite', { code: codes['removed admin'].url }), { status: 400, body: refused });
  await db.run("UPDATE users SET role='admin' WHERE email=?", ADMIN);

  const restricted = await invite(token, { allowed: ['secret@example.org', '@hidden.example'] });
  assert.deepEqual(await request('POST', '/auth/invite', { code: restricted.url }), { status: 200, body: { invited_by: 'Sam' } });
  for (const name of ['Main', ADMIN]) {
    await db.run('UPDATE profiles SET name=? WHERE user_id=(SELECT id FROM users WHERE email=?)', name, ADMIN);
    assert.deepEqual((await request('POST', '/auth/invite', { code: restricted.url })).body, { invited_by: null });
  }
});

test('an invite for certain people takes exact emails and exact domains only', async t => {
  const { addUser, invite, register, join, mail, request, db } = await start(t);
  const token = await addUser(ADMIN);
  const made = await invite(token, { allowed: ['Priya@Example.com', ' @Example.ORG ', 'priya@example.com'] });
  assert.deepEqual(made.allowed, ['priya@example.com', '@example.org']);
  for (const email of ['someone@example.com', 'xpriya@example.com', 'priya@example.com.evil.net', 'a@sub.example.org', 'a@notexample.org', 'a@example.org.evil.net', 'a@example.orgs', 'example.org@evil.net', 'priya+x@example.com']) {
    assert.deepEqual(await register(email, made.url), { status: 400, body: wrongEmail }, email);
  }
  assert.equal(mail.length, 0, 'nothing is sent to anyone else');
  assert.equal((await join('PRIYA@example.com', made.url)).status, 200);
  assert.equal((await join('Anyone@EXAMPLE.org', made.url)).status, 200);
  // The email is checked again when the account is made.
  const pending = await register('late@example.org', made.url);
  await db.run('UPDATE invites SET allowed=? WHERE id=?', '["priya@example.com"]', made.id);
  assert.deepEqual(await request('POST', '/auth/verify-email', { challenge: pending.body.challenge, code: mail.at(-1).code }), { status: 400, body: wrongEmail });

  for (const input of [{ allowed: [] }, { allowed: ['example.org'] }, { allowed: ['@'] }, { allowed: ['@localhost'] }, { allowed: ['a@b@example.org'] }, { allowed: Array(501).fill('@example.org') }, { max_joins: 0 }, { max_joins: 1.5 }, { max_joins: '2' }, { expires_in_days: 2 }, { user_id: 'someone' }, { max_joins: undefined }]) {
    assert.equal((await request('POST', '/admin/invites', { allowed: null, max_joins: null, expires_in_days: null, ...input }, token)).status, 400, JSON.stringify(input));
  }
});

test('simultaneous sign-ups across servers never pass the limit', async t => {
  const first = await start(t), second = await start(t, {}, first.database);
  const token = await first.addUser(ADMIN);
  const made = await first.invite(token, { max_joins: 3 });
  const people = [];
  for (let index = 0; index < 8; index++) {
    const app = index % 2 ? first : second, email = `person${index}@example.com`;
    people.push({ app, email, pending: await app.register(email, made.url) });
  }
  assert.ok(people.every(({ pending }) => pending.status === 202), 'asking for a code takes no place');
  const answers = await overlap(t, first.database, tx => tx.get('SELECT id FROM invites WHERE id=? FOR UPDATE', made.id), people.map(({ app, email, pending }) => () => app.verify(pending, email)));
  assert.equal(answers.filter(answer => answer.status === 200).length, 3);
  for (const answer of answers.filter(answer => answer.status !== 200)) assert.deepEqual(answer, { status: 400, body: refused });
  assert.equal((await first.users()).length, 4, 'no account is left behind');
  const [item] = (await first.request('GET', '/admin/invites', undefined, token)).body.items;
  assert.equal(item.joined, 3); assert.equal(item.status, 'used_up');
  // A place is not given back when someone leaves.
  await first.db.run("DELETE FROM users WHERE email LIKE 'person%'");
  assert.deepEqual(await first.register('late@example.com', made.url), { status: 400, body: refused });
});

test('an invite that ends or is turned off between the two steps makes no account', async t => {
  const { addUser, invite, register, verify, users, request, db } = await start(t);
  const token = await addUser(ADMIN);
  const stops = {
    'ended@example.com': made => db.run('UPDATE invites SET expires_at=? WHERE id=?', new Date().toISOString(), made.id),
    'off@example.com': made => request('DELETE', `/admin/invites/${made.id}`, undefined, token),
  };
  for (const [email, stop] of Object.entries(stops)) {
    const made = await invite(token), pending = await register(email, made.url);
    assert.equal(pending.status, 202);
    await stop(made);
    assert.deepEqual(await verify(pending, email), { status: 400, body: refused });
  }
  assert.deepEqual(await users(), [ADMIN]);
});

test('accounts that already exist sign in, finish verifying and connect a desktop without an invite', async t => {
  const { addUser, invite, register, verify, request, mail } = await start(t);
  const token = await addUser(ADMIN), viewer = await addUser('viewer@example.com');
  assert.ok(viewer);
  const verifier = 'v'.repeat(43), challenge = createHash('sha256').update(verifier).digest('base64url');
  const { body: { code } } = await request('POST', '/auth/desktop/authorize', { challenge }, viewer);
  assert.equal((await request('POST', '/auth/desktop/exchange', { code, verifier })).status, 200);

  await addUser('unfinished@example.com', 'Old', false);
  const made = await invite(token, { max_joins: 1 });
  assert.deepEqual(await register('unfinished@example.com', made.url), { status: 409, body: { error: 'Email is already registered' } });
  const pending = await request('POST', '/auth/login', { email: 'unfinished@example.com', password });
  assert.equal(pending.status, 202); assert.equal(mail.at(-1).email, 'unfinished@example.com');
  assert.equal((await verify(pending, 'unfinished@example.com')).status, 200);
  assert.equal((await request('GET', '/admin/invites', undefined, token)).body.items[0].joined, 0);
});

test('admin routes refuse everyone else, and API keys and connected apps even of an admin', async t => {
  const { addUser, invite, request, db } = await start(t);
  const admin = await addUser(ADMIN), viewer = await addUser('viewer@example.com', 'Lee');
  const made = await invite(admin);
  const calls = [['GET', '/admin/invites'], ['POST', '/admin/invites', { allowed: null, max_joins: 1, expires_in_days: 7 }], ['DELETE', `/admin/invites/${made.id}`], ['GET', '/admin/anything-later'], ['GET', '/ADMIN/invites/']];
  const { id: user } = await db.get('SELECT id FROM users WHERE email=?', ADMIN), { id: profile } = await db.get('SELECT id FROM profiles WHERE user_id=?', user);
  const { body: { key } } = await request('POST', '/account/integrations', { name: 'Test', profile_id: profile, scope: 'library:read library:write', expires_in_days: 30 }, admin);
  assert.equal((await request('GET', '/v1/profile', undefined, key)).status, 200, 'the key itself works');
  await db.run("INSERT INTO integration_grants(id,user_id,profile_id,kind,name,scopes,expires_at) VALUES('grant',?,?,'oauth','Test','library:read library:write','2100')", user, profile);
  await db.run("INSERT INTO integration_tokens(token_hash,grant_id,audience,expires_at) VALUES(?,'grant','https://wadi.example/api/mcp','2100')", createHash('sha256').update('oauth-token').digest('hex'));
  for (const [method, path, body] of calls) {
    assert.equal((await request(method, path, body)).status, 401, `${method} ${path} signed out`);
    assert.deepEqual(await request(method, path, body, viewer), { status: 403, body: { error: 'Only an admin can do this.' } }, `${method} ${path} as a member`);
    assert.equal((await request(method, path, body, key)).status, 401, `${method} ${path} with an API key`);
    assert.equal((await request(method, path, body, 'oauth-token')).status, 401, `${method} ${path} with an OAuth token`);
  }
  assert.equal((await db.all('SELECT id FROM invites')).length, 1);

  // A change of role applies to the next request, in both directions.
  assert.equal((await request('GET', '/auth/me', undefined, viewer)).body.role, 'member');
  await db.run("UPDATE users SET role='admin' WHERE email='viewer@example.com'");
  assert.equal((await request('GET', '/auth/me', undefined, viewer)).body.role, 'admin');
  assert.deepEqual((await request('GET', '/admin/invites', undefined, viewer)).body, { items: [] }, 'an admin sees only their own');
  await request('DELETE', `/admin/invites/${made.id}`, undefined, viewer);
  assert.equal((await db.all('SELECT id FROM invites')).length, 1, 'and turns off only their own');
  await db.run("UPDATE users SET role='member'");
  for (const token of [admin, viewer]) assert.equal((await request('GET', '/admin/invites', undefined, token)).status, 403);
});

test('no route lets someone set a role', async t => {
  const { addUser, invite, request, verify, db } = await start(t);
  const admin = await addUser(ADMIN), viewer = await addUser('viewer@example.com', 'Lee'), made = await invite(admin);
  const extra = { role: 'admin', user: { role: 'admin' }, account: { role: 'admin' } };
  const pending = await request('POST', '/auth/register', { email: 'new@example.com', password, invite: made.url, ...extra });
  assert.equal(pending.status, 202); assert.equal((await verify(pending, 'new@example.com')).status, 200);
  const { id: profile, user_id: user } = await db.get("SELECT profiles.* FROM profiles JOIN users ON users.id=user_id WHERE email='viewer@example.com'");
  const { body: { key } } = await request('POST', '/account/integrations', { name: 'Test', profile_id: profile, scope: 'library:read library:write', expires_in_days: 30 }, viewer);
  const routes = [
    ['POST', '/auth/login', { email: 'viewer@example.com', password }], ['PUT', '/auth/me', {}], ['POST', '/auth/me', {}],
    ['POST', '/profiles', { name: 'Two' }], ['PUT', `/profiles/${profile}`, { name: 'Lee' }], ['POST', '/profiles/select', { profile_id: profile }], ['PUT', `/profiles/${profile}/playback-settings`, {}],
    ['PUT', '/settings/introdb', { enabled: true }], ['PUT', '/settings/browse-layout', {}], ['PUT', '/settings/playback', {}], ['PUT', '/settings/player-defaults', {}],
    ['POST', '/account/password', { currentPassword: 'wrong', newPassword: password }], ['PUT', '/account', {}], ['POST', '/account/import', {}],
    ['POST', '/account/integrations', { name: 'Two', profile_id: profile, scope: 'library:read', expires_in_days: 1 }],
    ['PUT', `/admin/users/${user}`, {}], ['POST', '/lists', { name: 'Two' }],
  ];
  for (const [method, path, body] of routes) await request(method, path, { ...body, ...extra }, viewer);
  for (const [method, path, body] of [['POST', '/v1/lists', { name: 'Three' }], ['PUT', '/v1/profile', {}], ['POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_list', arguments: { name: 'Four', ...extra } } }]]) await request(method, path, { ...body, ...extra }, key);
  assert.deepEqual(await db.all('SELECT email,role FROM users ORDER BY email'), [{ email: ADMIN, role: 'admin' }, { email: 'new@example.com', role: 'member' }, { email: 'viewer@example.com', role: 'member' }]);
  await assert.rejects(db.run("UPDATE users SET role='owner'"), { code: '23514' });
});

test('deleting the admin removes the invites and keeps the people who joined', async t => {
  const { addUser, invite, join, register, verify, request, users, db } = await start(t);
  const token = await addUser(ADMIN), made = await invite(token, { allowed: ['@example.org'], max_joins: 5 });
  assert.equal((await join('friend@example.org', made.url)).status, 200);
  const exported = (await request('GET', '/account/export', undefined, token)).body;
  assert.equal(exported.invites.length, 1); assert.equal(exported.invites[0].joined, 1); assert.equal(exported.invites[0].allowed, '["@example.org"]');
  assert.ok(!JSON.stringify(exported).includes(made.url.split('/').at(-1).replaceAll('-', '')), 'the export holds no working code');

  const pending = await register('late@example.org', made.url);
  await db.run('UPDATE users SET password_hash=? WHERE email=?', await hash(password), ADMIN);
  assert.equal((await request('DELETE', '/account', { email: ADMIN, password }, token)).status, 200);
  assert.equal((await db.all('SELECT id FROM invites')).length, 0);
  assert.deepEqual(await verify(pending, 'late@example.org'), { status: 400, body: refused });
  assert.deepEqual(await users(), ['friend@example.org']);
  assert.equal((await request('POST', '/auth/login', { email: 'friend@example.org', password })).status, 200);
});

test('guessing codes is limited per network without blocking sign-in', async t => {
  const { addUser, request, register } = await start(t);
  await addUser(ADMIN);
  for (let index = 0; index < 60; index++) assert.equal((await request('POST', '/auth/invite', { code: `guess${index}` })).status, 400);
  const blocked = await request('POST', '/auth/invite', { code: 'guess' });
  assert.equal(blocked.status, 429); assert.match(blocked.body.error, /^Too many invite checks\. Try again in \d+ seconds\.$/);
  assert.equal((await register('new@example.com', 'guess')).status, 429, 'sign-up shares the limit');
  assert.equal((await request('POST', '/auth/login', { email: ADMIN, password })).status, 200);
});
