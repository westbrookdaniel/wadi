import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { deflateSync } from 'node:zlib';
import { library } from './library.js';
import { createApp } from './main.js';
import { testDatabase } from './test-database.js';

const pack = (anchor, length, seen) => { const bits = Buffer.alloc(Math.ceil(length / 8)); for (const index of seen) bits[index >> 3] |= 1 << (index & 7); return `${anchor}:${length}:${deflateSync(bits).toString('base64')}`; };
const film = (id, value) => ({ type: 'movie', id, at: '2025-03-01T20:00:00.000Z', position: 0, watched: false, hidden: false, ...value });
const show = (id, value) => film(id, { type: 'series', video: `${id}:1:2`, ...value });

async function setUp(t) {
  const { app, db } = createApp({ database: await testDatabase(t), allowPrivateAddons: true });
  const asked = [];
  // Every path that is not a known failure is an addon, set up with whatever comes before "manifest.json".
  const addon = createServer((req, res) => {
    asked.push(req.url);
    const json = value => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
    if (req.url.includes('/down/')) return res.writeHead(503).end();
    if (req.url.includes('/odd/')) return json({ hello: 'there' });
    const meta = /\/meta\/series\/([^/]+)\.json$/.exec(req.url);
    if (meta?.[1].startsWith('tt404')) return json({});
    if (meta) return json({ meta: { id: meta[1], type: 'series', name: `Show ${meta[1]}`, videos: Array.from({ length: 10 }, (_, index) => ({ id: `${meta[1]}:1:${index + 1}`, season: 1, episode: index + 1, title: `Part ${index + 1}` })) } });
    const details = req.url.includes('details');
    json({ id: 'test.maple', name: 'Maple', version: '1.0.0', resources: [details ? 'meta' : 'stream'], types: ['movie', 'series'], idPrefixes: ['tt'], catalogs: [] });
  }).listen(0, '127.0.0.1');
  const server = createServer(app).listen(0, '127.0.0.1');
  await Promise.all([once(addon, 'listening'), once(server, 'listening')]);
  t.after(async () => { for (const each of [server, addon]) { each.closeAllConnections(); each.close(); } await db.close(); });
  for (const user of ['u', 'other']) {
    await db.run("INSERT INTO users(id,email,password_hash,email_verified_at) VALUES(?,?,'unused','2026-01-01')", user, `${user}@example.test`);
    for (const profile of ['a', 'b']) await db.run('INSERT INTO profiles(id,user_id,name) VALUES(?,?,?)', `${user}-${profile}`, user, profile);
    await db.run("INSERT INTO sessions(id,user_id,profile_id,token_hash,expires_at) VALUES(?,?,?,?,'2099-01-01')", user, user, `${user}-a`, createHash('sha256').update(user).digest('hex'));
  }
  const call = async (method, path, body, { profile = 'u-a', user = 'u' } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { Authorization: `Bearer ${user}`, 'Content-Type': 'application/json', 'X-Wadi-Profile': profile }, body: body && JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  const send = async (part, body, options) => { const answer = await call('POST', `/api/import/${part}`, body, options); assert.equal(answer.status, 200, JSON.stringify(answer.body)); return answer.body; };
  const history = (items, options) => send('history', { items, ask: true, ...options?.body }, options);
  const states = profile => db.all('SELECT media_id AS id,video_id AS video,watched,position_seconds AS position,duration_seconds AS duration,updated_at AS at,dismissed_at AS hidden FROM watch_states WHERE profile_id=? ORDER BY media_id,updated_at,video_id', profile ?? 'u-a');
  return { db, call, send, history, states, asked, origin: `http://127.0.0.1:${addon.address().port}` };
}

test('addons are added after the others, in order, and one that fails stops nothing', async t => {
  const { call, send, db, origin } = await setUp(t);
  const warned = t.mock.method(console, 'warn', () => {});
  await call('POST', '/api/addons/install', { url: `${origin}/secret-first/manifest.json` });
  const urls = ['secret-one/manifest.json', 'down/secret-two/manifest.json', 'odd/secret-three/manifest.json', 'secret-first', 'secret-four/manifest.json', 'manifest.json'].map(path => `${origin}/${path}`);
  const { items } = await send('addons', { urls });
  assert.deepEqual(items.map(item => item.status), ['added', 'failed', 'failed', 'already', 'added', 'added'], 'the same manifest id, set up differently, is another addon');
  assert.match(items[1].error, /^The addon provider \(127\.0\.0\.1\) returned HTTP 503/);
  assert.equal(items[2].error, 'The addon sent an unexpected answer.');
  assert.doesNotMatch(JSON.stringify([items, warned.mock.calls.map(({ arguments: values }) => values)]), /secret/, 'links can hold keys');
  const installed = async () => (await call('GET', '/api/addons')).body.items.map(item => item.source_url.replace(`${origin}/`, ''));
  const order = ['secret-first/manifest.json', 'secret-one/manifest.json', 'secret-four/manifest.json', 'manifest.json'];
  assert.deepEqual(await installed(), order);

  const again = await send('addons', { urls: [...urls.slice(3), `${origin.replace('127.0.0.1', 'localhost')}/manifest.json`] });
  assert.deepEqual(again.items.map(item => item.status), Array(4).fill('already'), 'and the same addon at another address is not');
  assert.deepEqual(await installed(), order);
  assert.deepEqual((await call('GET', '/api/addons', undefined, { user: 'other', profile: 'other-a' })).body.items, []);

  await db.run("INSERT INTO addons(id,user_id,source_url,transport,manifest_json) SELECT 'x'||n,'u','https://x'||n||'.example.test/manifest.json','http',(SELECT manifest_json FROM addons LIMIT 1) FROM generate_series(1,195) n");
  const full = await send('addons', { urls: [`${origin}/five/manifest.json`, `${origin}/six/manifest.json`] });
  assert.deepEqual(full.items, [{ status: 'added' }, { status: 'failed', error: 'You can have up to 200 addons.' }]);
});

test('addons on private addresses and other kinds of link are refused', async t => {
  const { app, db } = createApp({ database: await testDatabase(t) });
  t.mock.method(console, 'warn', () => {});
  await db.run("INSERT INTO users(id,email,password_hash,email_verified_at) VALUES('u','u@example.test','unused','2026-01-01')");
  await db.run("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES('u','u',?,'2099-01-01')", createHash('sha256').update('u').digest('hex'));
  const server = createServer(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/import/addons`, { method: 'POST', headers: { Authorization: 'Bearer u', 'Content-Type': 'application/json' },
    body: JSON.stringify({ urls: ['http://127.0.0.1:11470/manifest.json', 'http://[::1]/manifest.json', 'http://169.254.169.254/latest', 'javascript:alert(1)', 'file:///etc/passwd', 'nonsense'] }) });
  const { items } = await response.json();
  assert.deepEqual(items.map(item => item.status), Array(6).fill('failed'));
  assert.equal(items[2].error, 'Addon must use a public address');
  assert.equal(Number((await db.get('SELECT count(*) AS n FROM addons')).n), 0);
});

test('imports at the same time stay within the limit, and add nothing twice', async t => {
  const { db, call, origin } = await setUp(t);
  await db.run(`INSERT INTO addons(id,user_id,source_url,transport,manifest_json) SELECT 'a'||n,'u','https://a'||n||'.example.test/x','http','{"id":"z","name":"Z","version":"1","resources":["stream"]}' FROM generate_series(1,195) n`);
  const urls = name => Array.from({ length: 6 }, (_, index) => `${origin}/${name}-${index}/manifest.json`);
  const answers = await Promise.all(['one', 'one', 'two', 'three'].map(name => call('POST', '/api/import/addons', { urls: urls(name) })));
  assert.deepEqual(answers.map(answer => answer.status), [200, 200, 200, 200]);
  const all = answers.flatMap(answer => answer.body.items.map(item => item.status));
  assert.deepEqual([all.filter(status => status === 'added').length, (await db.get("SELECT count(*)::int AS n FROM addons WHERE user_id='u'")).n], [5, 200]);
});

test('the library keeps its dates and order, and what is already saved', async t => {
  const { call, send, db } = await setUp(t);
  const lists = (await call('GET', '/api/lists')).body.items;
  const saved = async () => (await call('GET', `/api/lists/${lists[0].id}/items`)).body.items.map(item => [item.media_id, item.title, item.created_at]);
  await call('POST', `/api/lists/${lists[0].id}/items`, { media_type: 'movie', media_id: 'tt1', title: 'My own name' });
  const mine = (await saved())[0];
  const items = [{ type: 'movie', id: 'tt1', name: 'Their name', at: '2020-01-01T00:00:00.000Z' }, { type: 'series', id: 'tt2', name: '<b>Bold</b> & co', poster: 'https://art.example.test/2.jpg', year: '2019-', at: '2021-01-01T00:00:00Z' }, { type: 'tv', id: 'news:1', name: 'News', at: '2022-01-01T00:00:00.000Z' }];
  await send('library', { items });
  const after = [mine, ['news:1', 'News', '2022-01-01T00:00:00.000Z'], ['tt2', '<b>Bold</b> & co', '2021-01-01T00:00:00.000Z']];
  assert.deepEqual(await saved(), after);
  await send('library', { items: [...items, ...items] });
  assert.deepEqual(await saved(), after, 'again');
  await send('library', { items: [{ ...items[0], id: 'tt3', at: '2999-01-01T00:00:00.000Z' }] });
  assert.ok((await saved()).find(([id]) => id === 'tt3')[2] <= new Date().toISOString(), 'nothing is from the future');
  assert.equal((await db.all("SELECT 1 FROM list_items WHERE profile_id<>'u-a'")).length, 0);

  // A profile that has never opened its lists has none yet.
  await send('library', { items }, { profile: 'u-b' });
  assert.deepEqual((await db.all("SELECT lists.name,count(*)::int AS n FROM list_items JOIN lists ON lists.id=list_id WHERE lists.profile_id='u-b' GROUP BY lists.name")), [{ name: 'Saved', n: 3 }]);
  assert.equal((await call('GET', '/api/account/export')).body.list_items.length, 7);
});

test('someone else’s profile, and anything unexpected, is refused', async t => {
  const { call, db } = await setUp(t);
  const saved = { type: 'movie', id: 'tt1', name: 'Paper Comet', at: '2020-01-01T00:00:00.000Z' };
  for (const [part, body] of [['library', { items: [saved] }], ['history', { items: [film('tt1', { watched: true })], ask: true }]]) {
    assert.equal((await call('POST', `/api/import/${part}`, body, { profile: 'other-a' })).status, 404);
    assert.equal((await call('POST', `/api/import/${part}`, { ...body, email: 'someone@example.test' })).status, 400, 'only what is needed');
    assert.equal((await call('POST', `/api/import/${part}`, { ...body, items: Array(501).fill(body.items[0]) })).status, 400);
    for (const wrong of [{ id: '' }, { id: 'a\0b' }, { id: '\ud800' }, { id: '漢'.repeat(400) }, { type: 'other' }, { at: 'yesterday' }, { extra: 1 }]) assert.equal((await call('POST', `/api/import/${part}`, { ...body, items: [{ ...body.items[0], ...wrong }] })).status, 400, JSON.stringify(wrong));
  }
  for (const poster of ['javascript:alert(1)', 'http://art.example.test/1.jpg', 'https://']) assert.equal((await call('POST', '/api/import/library', { items: [{ ...saved, poster }] })).status, 400);
  for (const wrong of [{ position: -1 }, { position: 1.5 }, { position: 1e12 }, { seen: 'x'.repeat(8193) }]) assert.equal((await call('POST', '/api/import/history', { items: [film('tt1', wrong)], ask: true })).status, 400);
  assert.equal((await call('POST', '/api/import/history', { items: Array.from({ length: 13 }, (_, index) => show(`tt${index}`, { seen: 'x:1:x' })), ask: true })).status, 400, 'more shows than one request has time for');
  assert.equal(Number((await db.get('SELECT (SELECT count(*) FROM list_items)+(SELECT count(*) FROM watch_states) AS n')).n), 0);
});

test('films, places and the episodes of a show', async t => {
  const { call, send, history, states, asked, origin } = await setUp(t);
  await send('addons', { urls: [`${origin}/details/manifest.json`] });
  const items = [
    film('tt1', { watched: true }), film('tt2', { position: 1800, duration: 6000 }), film('tt3', { position: 60, duration: 6000, hidden: true }), film('tt4', {}),
    show('tt5', { position: 700, duration: 1500, seen: pack('tt5:1:1', 1, [0]) }),
    show('tt6', { video: 'tt6:1:5', position: 1, seen: pack('tt6:1:4', 4, [0, 1, 3]) }),
    show('tt404', { watched: true, position: 1400, duration: 1500, seen: pack('tt404:1:2', 2, [0, 1]) }),
    // Nobody has this list either, but the last episode seen is written out.
    show('tt4040', { video: 'tt4040:4:1', position: 90, duration: 1500, seen: pack('tt4040:3:9', 30, [3, 29]) }),
    show('tt8', { position: 30, seen: 'not:1:readable' }),
  ];
  assert.deepEqual(await history(items), { missed: 2 });
  const at = '2025-03-01T20:00:00.000Z', before = second => `2025-03-01T19:59:${second}.000Z`;
  const expected = [
    { id: 'tt1', video: null, watched: 1, position: 0, duration: null, at, hidden: null },
    { id: 'tt2', video: null, watched: 0, position: 1800, duration: 6000, at, hidden: null },
    { id: 'tt3', video: null, watched: 0, position: 60, duration: 6000, at, hidden: at },
    { id: 'tt404', video: 'tt404:1:2', watched: 1, position: 1400, duration: 1500, at, hidden: null },
    { id: 'tt4040', video: 'tt4040:3:9', watched: 1, position: 0, duration: null, at, hidden: null },
    { id: 'tt4040', video: 'tt4040:4:1', watched: 0, position: 90, duration: 1500, at, hidden: null },
    { id: 'tt5', video: 'tt5:1:1', watched: 1, position: 0, duration: null, at, hidden: null },
    { id: 'tt5', video: 'tt5:1:2', watched: 0, position: 700, duration: 1500, at, hidden: null },
    { id: 'tt6', video: 'tt6:1:1', watched: 1, position: 0, duration: null, at: before(58), hidden: null },
    { id: 'tt6', video: 'tt6:1:2', watched: 1, position: 0, duration: null, at: before(59), hidden: null },
    { id: 'tt6', video: 'tt6:1:4', watched: 1, position: 0, duration: null, at, hidden: null },
    { id: 'tt6', video: 'tt6:1:5', watched: 0, position: 1, duration: null, at, hidden: null },
    { id: 'tt8', video: 'tt8:1:2', watched: 0, position: 30, duration: null, at, hidden: null },
  ];
  assert.deepEqual(await states(), expected);
  assert.deepEqual((await call('GET', '/api/continue-watching')).body.items.map(item => item.media_id).sort(), ['tt2', 'tt4040', 'tt5', 'tt6', 'tt8']);
  assert.deepEqual((await call('GET', '/api/episodes/series/tt6')).body.items.filter(item => item.watched).map(item => item.id), ['tt6:1:1', 'tt6:1:2', 'tt6:1:4']);

  const looked = asked.filter(path => path.includes('/meta/')).length;
  await history(items); await history([...items, ...items].filter(item => !item.seen));
  assert.deepEqual(await states(), expected, 'again');
  assert.equal(asked.filter(path => path.includes('/meta/')).length, looked + 2, 'only the lists that are still missing are asked for');
  await history(items, { body: { ask: false } });
  assert.equal(asked.filter(path => path.includes('/meta/')).length, looked + 2);
  assert.deepEqual(await states('u-b'), []);
});

test('nothing newer in Wadi changes, and nothing seen becomes unseen', async t => {
  const { db, history, states } = await setUp(t);
  const old = '2024-01-01T00:00:00.000Z', at = '2025-03-01T20:00:00.000Z', recent = '2026-01-01T00:00:00.000Z';
  const put = (id, video, watched, position, when, hidden = null) => db.run('INSERT INTO watch_states(id,user_id,profile_id,media_type,media_id,video_id,watched,position_seconds,duration_seconds,updated_at,dismissed_at) VALUES(?,?,?,?,?,?,?,?,6000,?,?)', `${id}${video}`, 'u', 'u-a', video ? 'series' : 'movie', id, video, watched, position, when, hidden);
  await put('tt1', null, 0, 900, recent); await put('tt2', null, 1, 5900, old); await put('tt3', null, 0, 900, old, old); await put('tt4', 'tt4:3:1', 0, 500, recent); await put('tt5', 'tt5:1:1', 0, 500, old);
  await history([film('tt1', { watched: true }), film('tt2', { position: 300 }), film('tt3', { position: 1200 }), show('tt4', { position: 100 }), show('tt5', { position: 100 })]);
  assert.deepEqual((await states()).map(({ duration: _duration, ...row }) => row), [
    { id: 'tt1', video: null, watched: 0, position: 900, at: recent, hidden: null },
    { id: 'tt2', video: null, watched: 1, position: 300, at, hidden: null },
    { id: 'tt3', video: null, watched: 0, position: 1200, at, hidden: null },
    { id: 'tt4', video: 'tt4:1:2', watched: 0, position: 100, at, hidden: at },
    { id: 'tt4', video: 'tt4:3:1', watched: 0, position: 500, at: recent, hidden: null },
    { id: 'tt5', video: 'tt5:1:1', watched: 0, position: 500, at: old, hidden: null },
    { id: 'tt5', video: 'tt5:1:2', watched: 0, position: 100, at, hidden: null },
  ]);
});

test('Continue Watching is the viewer’s own to clear, and old places are no dislike', async t => {
  const { db, history, states, call } = await setUp(t);
  const old = '2024-01-01T00:00:00.000Z', at = '2025-03-01T20:00:00.000Z', later = '2025-06-01T00:00:00.000Z';
  const put = (id, position, when, hidden) => db.run("INSERT INTO watch_states(id,user_id,profile_id,media_type,media_id,watched,position_seconds,duration_seconds,updated_at,dismissed_at) VALUES(?,'u','u-a','movie',?,0,?,6000,?,?)", id, id, position, when, hidden);
  await put('tt1', 500, old, later); await put('tt2', 500, old, null);
  await history([film('tt1', { position: 900 }), film('tt2', { position: 900, hidden: true }), film('tt3', { position: 60, duration: 6000, hidden: true })]);
  assert.deepEqual((await states()).map(({ id, position, hidden }) => [id, position, hidden]), [['tt1', 900, later], ['tt2', 900, null], ['tt3', 60, at]], 'removed since, still there, and never shown');
  const facts = ['tt1', 'tt3'].map(id => ({ facts: { id, type: 'movie', name: id, genres: ['drama'], cast: [], directors: [] } }));
  const learn = async () => { const { signals, seen } = await library({ db, userAddons: async () => [] }).history({ id: 'u', profile_id: 'u-a' }, { day: '2026-01-01', offered: facts, deadline: Date.now() + 1000 }); return [signals.map(item => [item.facts.id, item.signal]), seen.has('movie:tt3')]; };
  assert.deepEqual(await learn(), [[['tt1', 'removed']], true], 'it is still known, so it is not suggested');
  await call('PUT', '/api/watch-progress', { media_type: 'movie', media_id: 'tt3', position_seconds: 90, duration_seconds: 6000 });
  assert.equal((await states()).find(row => row.id === 'tt3').hidden, null, 'and it is back once played');
});

test('there is a limit to how often', async t => {
  const { db, call } = await setUp(t);
  await call('POST', '/api/import/history', { items: [film('tt1')], ask: false });
  await db.run("UPDATE integration_rate_limits SET count=2000 WHERE key LIKE 'import:%'");
  const { status, body } = await call('POST', '/api/import/history', { items: [film('tt1')], ask: false });
  assert.equal(status, 429); assert.match(body.error, /^Too many imports/);
  assert.equal((await call('POST', '/api/import/history', { items: [film('tt1')], ask: false }, { user: 'other', profile: 'other-a' })).status, 200);
});
