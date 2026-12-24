import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { publicLink } from './addon-fetch.js';
import { createApp } from './main.js';
import { testDatabase } from './test-database.js';

const day = number => `2026-03-${String(number).padStart(2, '0')}T20:00:00.000Z`;
const person = (id, name, value) => ({ id, name, avatar_key: 'avatar-3', theme_color: null, at: day(1), ...value });
const seen = (id, value) => ({ type: 'movie', id, video: null, watched: true, position: 0, duration: 6000, created: day(1), at: day(2), dismissed: null, ...value });
const film = (list, id, value) => ({ list, type: 'movie', id, video: null, title: `Film ${id}`, poster: null, year: null, at: day(1), ...value });
const title = id => ({ type: 'movie', id, name: `Film ${id}` });
const channel = (id, name, value) => ({ id, key: null, name, number: 5, colour: 'teal', config: { sources: [title('tt1')], order: 'inOrder' }, ...value });

async function setUp(t) {
  const { app, db } = createApp({ database: await testDatabase(t), passwordHashers: { verify: async () => true } });
  const server = createServer(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
  for (const user of ['u', 'other']) {
    await db.run("INSERT INTO users(id,email,password_hash,email_verified_at) VALUES(?,?,'unused','2026-01-01')", user, `${user}@example.test`);
    await db.run("INSERT INTO profiles(id,user_id,name) VALUES(?,?,'Main')", `${user}-a`, user);
    await db.run("INSERT INTO sessions(id,user_id,profile_id,token_hash,expires_at) VALUES(?,?,?,?,'2099-01-01')", user, user, `${user}-a`, createHash('sha256').update(user).digest('hex'));
  }
  const call = async (method, path, body, { user = 'u', profile = `${user}-a` } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { Authorization: `Bearer ${user}`, 'Content-Type': 'application/json', 'X-Wadi-Profile': profile }, body: body && JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  const send = async (part, items, more, options) => { const answer = await call('POST', `/api/restore/${part}`, { version: 1, items, ...more }, options); assert.equal(answer.status, 200, JSON.stringify(answer.body)); return answer.body; };
  const lists = async (names, options) => (await send('lists', names.map(name => ({ id: `old-${name}`, name, description: null, at: day(1), changed: day(1) })), { create: true }, options)).ids;
  const addon = (id, user = 'u') => db.run("INSERT INTO addons(id,user_id,source_url,transport,manifest_json) VALUES(?,?,?,'http',?)", id, user, `https://${id}.example.test/manifest.json`, JSON.stringify({ id, name: id, version: '1', resources: ['stream'] }));
  return { db, call, send, lists, addon };
}

test('profiles are matched by id, then by name, and others are made while there is room', async t => {
  const { db, send, call } = await setUp(t);
  const names = async () => (await call('GET', '/api/profiles')).body.items.map(item => item.name);
  const file = [person('p1', 'Maya'), person('p2', 'Theo', { avatar_key: 'https://art.example.test/theo.png', at: day(2) })];
  const { ids } = await send('profiles', file);
  assert.equal(ids[0], 'u-a', 'the profile an account starts with is the first of them, while nobody has used it');
  assert.deepEqual(await names(), ['Maya', 'Theo']);
  assert.deepEqual((await send('profiles', file)).ids, ids, 'again');

  // Maya took Theo's name since. Theo is still someone else.
  await db.run("UPDATE profiles SET name='Old' WHERE id=?", ids[1]); await db.run("UPDATE profiles SET name='Theo' WHERE id=?", ids[0]);
  const swapped = [person(ids[0], 'Maya'), person('gone', 'Theo', { avatar_key: 'http://192.168.1.1/reboot' })], second = (await send('profiles', swapped)).ids;
  assert.equal(second[0], ids[0]); assert.ok(!ids.includes(second[1]));
  assert.deepEqual((await send('profiles', swapped)).ids, second, 'and again');
  assert.deepEqual(await db.get('SELECT name,avatar_key FROM profiles WHERE id=?', second[1]), { name: 'Theo 2', avatar_key: 'avatar-1' });

  const many = Array.from({ length: 7 }, (_, index) => person(`n${index}`, `New ${index}`));
  assert.equal((await send('profiles', many)).ids.filter(Boolean).length, 2);
  assert.equal((await names()).length, 5);
  assert.ok((await send('profiles', [person('u-a', 'Main')], {}, { user: 'other' })).ids[0] === 'other-a', 'an id of another account is only a name');
  // One with something in it is left alone.
  await db.run("INSERT INTO user_settings(user_id,profile_id) VALUES('other','other-a')");
  assert.notEqual((await send('profiles', [person('p1', 'Maya')], {}, { user: 'other' })).ids[0], 'other-a');
  assert.deepEqual((await call('GET', '/api/restore', undefined, { user: 'other' })).body, { settings: true }); assert.deepEqual((await call('GET', '/api/restore')).body, { settings: false });
});

test('lists are filled in without doubles, and only this profile’s own', async t => {
  const { db, call, send, lists } = await setUp(t);
  const [saved] = (await call('GET', '/api/lists')).body.items;
  const [first, friday] = await lists(['saved', 'Friday']);
  assert.equal(first, saved.id);
  await send('items', [film(first, 'tt1', { poster: 'https://art.example.test/1.jpg' }), film(first, 'tt2', { poster: 'http://10.0.0.1/x.png' }), film(friday, 'tt1'), film(friday, 'tt1', { video: 'tt1:1' }), film(friday, 'tt3', { at: '2999-01-01T00:00:00Z' })]);
  const all = () => db.all('SELECT list_id,media_id,video_id,poster,created_at FROM list_items ORDER BY list_id,media_id,video_id');
  const before = await all();
  assert.equal(before.length, 5);
  assert.deepEqual(before.filter(row => row.list_id === first).map(row => row.poster).sort(), ['https://art.example.test/1.jpg', null], 'nothing is shown from inside a home');
  assert.ok(before.every(row => row.created_at <= new Date().toISOString()));
  assert.deepEqual(await lists(['saved', 'Friday']), [first, friday]);
  await send('items', before.map(row => film(row.list_id, row.media_id, { video: row.video_id })));
  assert.deepEqual(await all(), before, 'again');
  // Renamed since: still the same list.
  assert.deepEqual((await send('lists', [{ id: friday, name: 'Elsewhere', description: null, at: day(1), changed: day(1) }, { id: 'x', name: 'Unknown', description: null, at: day(1), changed: day(1) }], { create: false })).ids, [friday, null]);

  const [theirs] = await lists(['Theirs'], { user: 'other' });
  assert.deepEqual((await send('lists', [{ id: theirs, name: 'Mine', description: null, at: day(1), changed: day(1) }], { create: false })).ids, [null]);
  assert.equal((await call('POST', '/api/restore/items', { version: 1, items: [film(theirs, 'tt9')] })).status, 404);
  assert.equal((await call('POST', '/api/restore/items', { version: 1, items: [film(theirs, 'tt9')] }, { profile: 'other-a' })).status, 404);
  assert.equal((await db.all("SELECT 1 FROM list_items WHERE media_id='tt9'")).length, 0);
});

test('a profile that was given a look, or had a choice made in it, is not the unused one', async t => {
  const { db, call, send } = await setUp(t);
  await db.run("UPDATE profiles SET avatar_key='avatar-5',updated_at='2099-01-01T00:00:00.000Z' WHERE id='u-a'"); await db.run("UPDATE profiles SET theme_color='#123456',updated_at='2099-01-01T00:00:00.000Z' WHERE id='other-a'");
  for (const user of ['u', 'other']) assert.notEqual((await send('profiles', [person('p1', 'Maya')], {}, { user })).ids[0], `${user}-a`);
  assert.deepEqual(await db.all("SELECT name,avatar_key,theme_color FROM profiles WHERE id IN ('u-a','other-a') ORDER BY id"), [{ name: 'Main', avatar_key: 'avatar-1', theme_color: '#123456' }, { name: 'Main', avatar_key: 'avatar-5', theme_color: null }]);
  // From before those choices stayed on the device.
  await db.run("DELETE FROM profiles WHERE name='Maya'"); await db.run("UPDATE profiles SET avatar_key='avatar-1',updated_at=created_at WHERE id='u-a'"); await db.run("INSERT INTO player_settings(profile_id,value) VALUES('u-a','{\"playback_speed\":1.5}')");
  assert.deepEqual((await call('GET', '/api/restore')).body, { settings: true });
  assert.notEqual((await send('profiles', [person('p1', 'Maya')])).ids[0], 'u-a');
});

test('a new account gives its own first profile to the file, whatever picture that started with, but not once someone chose one', async t => {
  const { db, call, send } = await setUp(t);
  const signIn = async name => {
    await db.run("INSERT INTO users(id,email,password_hash,email_verified_at) VALUES(?,?,'unused','2026-01-01')", name, `${name}@example.test`);
    const { token, active_profile_id: profile } = (await call('POST', '/api/auth/login', { email: `${name}@example.test`, password: 'test-password' })).body;
    return { user: token, profile };
  };
  const fresh = await signIn('fresh'), chose = await signIn('chose');
  assert.notEqual((await db.get('SELECT avatar_key FROM profiles WHERE id=?', fresh.profile)).avatar_key, 'avatar-1');
  assert.equal((await send('profiles', [person('p1', 'Maya')], {}, fresh)).ids[0], fresh.profile);
  await db.run("UPDATE profiles SET created_at='2026-01-01T00:00:00.000Z',updated_at='2026-01-01T00:00:00.001Z' WHERE id=?", chose.profile);
  assert.equal((await call('PUT', `/api/profiles/${chose.profile}`, { name: 'Main', avatar_key: 'avatar-owl' }, chose)).status, 200);
  assert.notEqual((await send('profiles', [person('p1', 'Maya')], {}, chose)).ids[0], chose.profile);
  assert.deepEqual(await db.all('SELECT name,avatar_key FROM profiles WHERE user_id=? ORDER BY name', 'chose'), [{ name: 'Main', avatar_key: 'avatar-owl' }, { name: 'Maya', avatar_key: 'avatar-3' }]);
});

test('two lists of the file never become one', async t => {
  const { db, send } = await setUp(t), list = (id, name) => ({ id, name, description: null, at: day(1), changed: day(1) }), create = { create: true };
  const { ids: [friday, films] } = await send('lists', [list('1', 'Friday'), list('2', 'Films')], create), file = [list(friday, 'Friday'), list(films, 'Films')];
  // One is gone, and the other took its name.
  await db.run('DELETE FROM lists WHERE id=?', films); await db.run("UPDATE lists SET name='Films' WHERE id=?", friday);
  assert.deepEqual((await send('lists', file, { create: false })).ids, [friday, null]);
  const { ids } = await send('lists', file, create);
  assert.equal(ids[0], friday); assert.notEqual(ids[1], friday);
  assert.deepEqual((await db.all('SELECT name FROM lists ORDER BY name')).map(row => row.name), ['Films', 'Films 2']);
  assert.deepEqual((await send('lists', file, create)).ids, ids, 'again');
});

test('restores at the same time end as one would', async t => {
  const { db, call } = await setUp(t);
  const together = async (part, items, more) => { const answers = await Promise.all([items, items.toReversed(), items, items.toReversed()].map(each => call('POST', `/api/restore/${part}`, { version: 1, items: each, ...more }))); assert.deepEqual(answers.map(answer => answer.status), [200, 200, 200, 200], part); return answers; };
  const many = (count, make) => Array.from({ length: count }, (_, index) => make(index));
  await together('profiles', many(5, index => person(`p${index}`, `Person ${index}`)));
  const [{ body: { ids: [list] } }] = await together('lists', many(20, index => ({ id: `l${index}`, name: `List ${index}`, description: null, at: day(1), changed: day(1) })), { create: true });
  await together('items', many(500, index => film(list, `tt${index}`)));
  // In two orders, each would wait for what the other has.
  await together('history', many(500, index => seen(`tt${index}`)));
  await together('dismissals', many(500, index => ({ type: 'movie', id: `tt${index}`, at: day(1) })));
  await together('channels', many(30, index => channel(`c${index}`, `Channel ${index}`)));
  const counts = await db.get('SELECT (SELECT count(*)::int FROM profiles WHERE user_id=?) AS profiles,(SELECT count(*)::int FROM lists) AS lists,(SELECT count(*)::int FROM list_items) AS items,(SELECT count(*)::int FROM watch_states) AS states,(SELECT count(*)::int FROM channels) AS channels', 'u');
  assert.deepEqual(counts, { profiles: 5, lists: 20, items: 500, states: 500, channels: 30 });
});

test('of watch history the newest wins, cleared or not, and again changes nothing', async t => {
  const { db, call, send } = await setUp(t);
  const states = () => db.all('SELECT media_id AS id,watched,position_seconds AS position,updated_at AS at,dismissed_at AS dismissed FROM watch_states ORDER BY media_id');
  await send('history', [seen('tt1'), seen('tt2', { watched: false, position: 300, dismissed: day(3) }), seen('tt3', { watched: false, position: 50 }), seen('tt3', { at: day(1) })]);
  const first = [{ id: 'tt1', watched: 1, position: 0, at: day(2), dismissed: null }, { id: 'tt2', watched: 0, position: 300, at: day(2), dismissed: day(3) }, { id: 'tt3', watched: 0, position: 50, at: day(2), dismissed: null }];
  assert.deepEqual(await states(), first);
  // Cleared, moved on and put away in Wadi since then.
  await call('PUT', '/api/watch-state', { media_type: 'movie', media_id: 'tt1', watched: false, position_seconds: 0 });
  await call('PUT', '/api/watch-progress', { media_type: 'movie', media_id: 'tt2', position_seconds: 900, duration_seconds: 6000 });
  await call('PUT', '/api/continue-watching/dismissed', { media_type: 'movie', media_id: 'tt3', dismissed: true });
  const changed = await states();
  await send('history', [seen('tt1'), seen('tt2', { watched: false, position: 300, dismissed: day(3) }), seen('tt3', { watched: false, position: 50 })]);
  assert.deepEqual(await states(), changed);
  await send('history', [seen('tt3', { watched: false, position: 80, at: day(4) })]);
  assert.equal((await states())[2].position, 80); assert.ok((await states())[2].dismissed, 'put away after that, so it stays away');
  // A download from another account can be the newer one, and then its cleared places count too.
  await db.run('UPDATE watch_states SET updated_at=?,dismissed_at=NULL', day(1));
  await send('history', [seen('tt1', { watched: false }), seen('tt2', { watched: false }), seen('tt3', { at: '2999-01-01T00:00:00.000Z' })]);
  assert.deepEqual((await states()).map(row => [row.watched, row.position]), [[0, 0], [0, 0], [1, 0]]);
  assert.ok((await states()).every(row => row.at <= new Date().toISOString()));
  await send('dismissals', [{ type: 'movie', id: 'tt5', at: day(1) }, { type: 'movie', id: 'tt5', at: day(1) }]); await send('dismissals', [{ type: 'movie', id: 'tt5', at: day(2) }]);
  assert.deepEqual(await db.all('SELECT profile_id,media_id,created_at FROM pick_dismissals'), [{ profile_id: 'u-a', media_id: 'tt5', created_at: day(1) }]);
});

test('what was cleared from New episodes stays away, and when that was last opened is the later of the two', async t => {
  const { db, call, send } = await setUp(t), ago = days => new Date(Date.now() - days * 86400000).toISOString();
  const cleared = (video, at) => ({ show: 'tt1', video, at }), bell = async () => (await call('GET', '/api/episode-library?releases=1')).body.bell;
  const items = [cleared('tt1:1:1', ago(9)), cleared('tt1:1:1', ago(5)), cleared('tt1:1:2', '2999-01-01T00:00:00Z'), cleared('tt1:1:3', ago(200))];
  await send('cleared', items); await send('opened', [{ at: ago(4) }]);
  const first = await bell(), rows = () => db.all('SELECT * FROM cleared_episodes ORDER BY video_id'), saved = await rows();
  assert.deepEqual(first.cleared.sort(), [['tt1', 'tt1:1:1'], ['tt1', 'tt1:1:2']]); assert.ok(saved[0].cleared_at > ago(6)); assert.ok(saved[1].cleared_at <= new Date().toISOString());
  await send('cleared', items.slice(0, 1)); await send('opened', [{ at: ago(8) }]);
  assert.deepEqual([(await bell()).opened_at, await rows()], [first.opened_at, saved], 'again, or from an older download');
  await call('PUT', '/api/new-episodes/opened'); await call('PUT', '/api/new-episodes/cleared', { cleared: true, items: [{ media_id: 'tt2', video_ids: ['tt2:1:1'] }] });
  const since = await bell();
  await send('cleared', items); await send('opened', [{ at: ago(4) }]);
  assert.deepEqual([(await bell()).opened_at, (await bell()).cleared.length], [since.opened_at, 3]);
  await send('opened', [{ at: new Date().toISOString() }]);
  assert.ok((await bell()).opened_at > since.opened_at);
  // Looking at the list is not using the profile, or choosing settings.
  await call('PUT', '/api/new-episodes/opened', undefined, { user: 'other' });
  assert.deepEqual((await call('GET', '/api/restore', undefined, { user: 'other' })).body, { settings: false });
  assert.equal((await send('profiles', [person('p1', 'Maya')], {}, { user: 'other' })).ids[0], 'other-a');
  const { body } = await call('GET', '/api/account/export');
  assert.deepEqual([body.new_episodes_opened.length, body.cleared_episodes.length], [1, 3]);
});

test('channels come back with their lists and how far they had got', async t => {
  const { db, call, send, lists } = await setUp(t);
  const [friday] = await lists(['Friday']), [theirs] = await lists(['Theirs'], { user: 'other' });
  await db.run("INSERT INTO channels(id,user_id,profile_id,kind,ready_key,number,name,colour,config_json,updated_at) VALUES('ready','u','u-a','ready','genre:comedy',5,'Comedies','green',?,?)", JSON.stringify({ sources: [title('tt7')] }), day(1));
  const mix = { list: 'mix:theirs', name: 'Films', mix: { include: [], type: 'movie' }, titles: [title('tt1')], at: day(1) };
  const items = [
    channel('c1', 'Two of a name', { config: { order: 'inOrder', mode: 'going', timeZone: 'Europe/London', extra: true, sources: [{ list: 'old-Friday', name: 'Friday' }, { list: theirs, name: 'Theirs' }, { ...title('tt1'), type: 'series', poster: 'http://127.0.0.1/x', background: 'https://art.example.test/1.jpg' }],
      slots: [{ id: 'one', sources: [{ list: theirs, name: 'Theirs' }], days: [1], start: '20:00', count: 1, order: 'inOrder' }, { id: 'two', sources: [title('tt2')], days: [1], start: '21:00', count: 1, order: 'inOrder' }] }, aired: { main: { 'series:tt1': 'tt1:1:4' } } }),
    channel('c2', 'Two of a name'), channel('c3', 'Kept', { key: 'genre:comedy', config: { sources: [mix] } }), channel('c4', 'Only theirs', { config: { sources: [{ list: theirs, name: 'Theirs' }] } }),
    channel('c5', 'Broken', { config: { sources: 'all' } }), channel('c6', 'For You', { key: 'for-you', number: 'x', colour: 'red', aired: 'nonsense' }),
  ];
  const more = { lists: { 'old-Friday': friday } }, { ids } = await send('channels', items, more);
  assert.deepEqual(ids.map(Boolean), [true, true, true, false, false, true]);
  const rows = () => db.all('SELECT id,kind,ready_key,number,name,colour,config_json FROM channels ORDER BY number'), saved = await rows(), of = id => saved.find(row => row.id === id);
  assert.ok(!saved.some(row => row.id === 'ready'), 'the one made meanwhile is the one that was kept');
  assert.deepEqual([of(ids[2]).ready_key, of(ids[5]).ready_key, of(ids[5]).number, of(ids[5]).colour], ['genre:comedy', null, 1, 'blue']);
  assert.equal(new Set(saved.map(row => row.number)).size, 4);
  const config = JSON.parse(of(ids[0]).config_json);
  assert.deepEqual(config.sources, [{ list: friday, name: 'Friday' }, { type: 'series', id: 'tt1', name: 'Film tt1', background: 'https://art.example.test/1.jpg' }]);
  assert.deepEqual(config.slots.map(slot => slot.id), ['two']); assert.equal(config.timeZone, 'Europe/London'); assert.ok(!('extra' in config));
  assert.notEqual(JSON.parse(of(ids[2]).config_json).sources[0].list, mix.list);
  assert.doesNotMatch(JSON.stringify(saved), new RegExp(theirs));

  assert.deepEqual((await send('channels', items, more)).ids, ids, 'again');
  // The same in two requests, as a heavy one is.
  assert.deepEqual([...(await send('channels', items.slice(0, 1), more)).ids, ...(await send('channels', items.slice(1), { ...more, taken: [ids[0]] })).ids], ids);
  assert.deepEqual(await rows(), saved);
  // Its list was deleted, and is back under another id.
  await call('DELETE', `/api/lists/${friday}`);
  const [back] = await lists(['Friday']);
  await send('channels', items, { lists: { 'old-Friday': back, [friday]: back, 'mix:made-up': theirs } });
  assert.deepEqual(JSON.parse((await rows()).find(row => row.id === ids[0]).config_json), { ...config, sources: [{ list: back, name: 'Friday' }, config.sources[1]] });
  // A list that is here is never taken for another.
  const { ids: [other] } = await send('lists', [{ id: 'o', name: 'Other', description: null, at: day(1), changed: day(1) }], { create: true }), linked = await rows();
  await send('channels', items, { lists: { [back]: other } });
  assert.deepEqual(await rows(), linked);
  // It starts, and what it had got to goes out with the next download.
  assert.equal((await call('GET', '/api/channels')).status, 200);
  assert.deepEqual((await call('GET', '/api/account/export')).body.channel_places, [{ channel_id: ids[0], aired: { main: { 'series:tt1': 'tt1:1:4' } } }]);
  const full = await send('channels', Array.from({ length: 30 }, (_, index) => channel(`m${index}`, `More ${index}`, { number: 999 })));
  assert.equal(full.ids.filter(Boolean).length, 26);
  assert.ok((await rows()).every(row => row.number >= 1 && row.number <= 999));
});

test('an ordered channel goes on after the episode it had got to', async t => {
  const { db, send, call } = await setUp(t);
  await db.run("INSERT INTO addons(id,user_id,source_url,transport,manifest_json) VALUES('d','u','https://d.example.test/manifest.json','http',?)", JSON.stringify({ id: 'd', name: 'D', version: '1', resources: ['meta'], types: ['series'] }));
  const { updated_at: version } = await db.get("SELECT updated_at FROM addons WHERE id='d'"), now = new Date().toISOString();
  await db.run("INSERT INTO episode_catalogs VALUES('u','d','series','tt1',?,?,?)", version, JSON.stringify(Array.from({ length: 9 }, (_, index) => ({ id: `tt1:1:${index + 1}`, title: `Part ${index + 1}`, season: 1, episode: index + 1, released: '2020-01-01T00:00:00.000Z', runtime: 30 }))), now);
  await db.run("INSERT INTO title_facts VALUES('u','series','tt1',?,?)", JSON.stringify({ type: 'series', id: 'tt1', name: 'Show', genres: [], runtime: 30 }), now);
  for (const [name, mode] of [['Going', 'going'], ['Waits', 'waits']]) {
    const { ids: [id] } = await send('channels', [channel(name, name, { config: { sources: [{ type: 'series', id: 'tt1', name: 'Show' }], order: 'inOrder', mode }, aired: { main: { 'series:tt1': 'tt1:1:4' } } })]);
    await db.run("UPDATE user_settings SET browse_layout_json='{}'");
    const guide = (await call('POST', '/api/channels/refresh', { day: now.slice(0, 10) })).body.channels.find(item => item.id === id);
    assert.equal(guide.items[0]?.video, 'tt1:1:5', name);
  }
});

test('settings replace the ones here, for this profile’s own lists and addons', async t => {
  const { db, call, send, lists, addon } = await setUp(t);
  await addon('mine'); await addon('theirs', 'other');
  const [friday] = await lists(['Friday']), [theirs] = await lists(['Theirs'], { user: 'other' });
  const layout = { future: 1, newEpisodes: { showBadges: true, showCalendar: false, days: 7, includeSpecials: false, listId: 'old-Friday' }, hero: { hidden: false, source: 'catalog:old-addon:movie:top:x', rotate: true },
    pages: { home: { order: ['continue_watching', `watchlist:${theirs}`, 'watchlist:old-Friday', 'catalog:theirs:movie:top', 'catalog:old-addon:movie:top:x'], hidden: ['new_episodes', 'catalog:gone:movie:top'], catalogModes: { 'catalog:old-addon:movie:top:x': 'movie', 'catalog:theirs:movie:top': 'movie' } } } };
  const item = { layout, playback: { stream_action: 'external', external_player_preset: 'vlc', external_player_template: 'vlc://{url}' }, automatic: { enabled: true, preferredAddon: 'old-addon', countdownSeconds: 20 }, subtitles: {}, skip: false }, ids = { lists: { 'old-Friday': friday, x: theirs }, addons: { 'old-addon': 'mine', y: 'theirs' } };
  await send('settings', [item], ids);
  const read = async () => ({ layout: (await call('GET', '/api/settings/browse-layout')).body, playback: (await call('GET', '/api/settings/playback')).body, automatic: (await call('GET', '/api/profiles/u-a/playback-settings')).body.settings, subtitles: (await call('GET', '/api/profiles/u-a/subtitle-style')).body.style, skip: (await call('GET', '/api/settings/introdb')).body });
  const first = await read(), key = 'catalog:mine:movie:top:x';
  assert.deepEqual(first.layout, { newEpisodes: { ...layout.newEpisodes, listId: friday }, hero: { ...layout.hero, source: key }, pages: { home: { order: ['continue_watching', `watchlist:${friday}`, key], hidden: ['new_episodes'], catalogModes: { [key]: 'movie' } } } });
  assert.deepEqual([first.automatic.preferredAddon, first.automatic.countdownSeconds, first.playback.stream_action, first.subtitles, first.skip.enabled], ['mine', 20, 'external', null, false]);
  await send('settings', [item], ids);
  assert.deepEqual(await read(), first, 'again');
  // What makes no sense leaves things as they are.
  await send('settings', [{ layout: 'x', playback: { stream_action: 'external', external_player_template: 'javascript:{url}' }, automatic: { countdownSeconds: 9000 }, subtitles: { subtitle_size: 99 }, skip: null }]);
  assert.deepEqual({ ...await read(), skip: first.skip }, first);
  // A part of Home that is not known here is left out, and the rest of it is kept.
  const { pages } = first.layout, later = { hero: { hidden: false, sources: ['auto'], rotate: true }, newEpisodes: { days: 'all' }, madeForYou: 7, pages };
  await send('settings', [{ ...item, layout: later }], ids);
  assert.deepEqual((await read()).layout, { pages });
  await send('player', [{ type: '', id: '', value: { playback_speed: 1.5, hello: 1 } }, { type: 'movie', id: 'tt1', value: { subtitle_language: 'en' } }, { type: 'movie', id: 'tt2', value: { playback_speed: 'fast' } }, { type: 'movie', id: 'tt3', value: { playback_speed: 1e9 } }, { type: 'movie', id: 'tt4', value: { subtitle_outline_width: -5 } }]);
  assert.deepEqual(await db.all('SELECT * FROM player_settings ORDER BY media_id'), [{ profile_id: 'u-a', media_type: '', media_id: '', value: '{"playback_speed":1.5}' }, { profile_id: 'u-a', media_type: 'movie', media_id: 'tt1', value: '{"subtitle_language":"en"}' }]);
});

test('the top of Home comes back with every source that is here, in order', async t => {
  const { call, send, lists, addon } = await setUp(t);
  await addon('mine');
  const [friday] = await lists(['Friday']), ids = { lists: { 'old-Friday': friday }, addons: { 'old-addon': 'mine' } };
  const restored = async hero => { await send('settings', [{ layout: { hero: { rotate: true, ...hero }, pages: { home: {} } }, playback: {}, automatic: {}, subtitles: {}, skip: null }], ids); return (await call('GET', '/api/settings/browse-layout')).body.hero; };
  const on = (key, value = true) => ({ key, on: value }), catalog = id => `catalog:${id}:movie:top`, list = id => `watchlist:${id}`;
  assert.deepEqual(await restored({ hidden: false, source: list('old-Friday'), keepRows: false, sources: [on('auto', false), on(list('old-Friday')), on(catalog('gone')), on(catalog('old-addon')), on('first', false)] }),
    { hidden: false, source: list(friday), rotate: true, keepRows: false, sources: [on('auto', false), on(list(friday)), on(catalog('mine')), on('first', false)] });
  // The first of them is not here. The next one leads, and none is turned off for it.
  assert.deepEqual(await restored({ hidden: false, source: catalog('gone'), sources: [on(catalog('gone')), on(catalog('old-addon')), on(list('old-Friday'))] }),
    { hidden: false, source: catalog('mine'), rotate: true, sources: [on(catalog('mine')), on(list(friday)), on('auto', false)] });
  assert.deepEqual(await restored({ hidden: false, source: catalog('gone'), sources: [on(catalog('gone')), on('auto', false)] }), { hidden: false, source: 'auto', rotate: true, sources: [on('auto')] }, 'as before there were several');
  assert.deepEqual(await restored({ hidden: true, source: list('old-Friday'), sources: [on(list('old-Friday'), false), on('auto', false)] }), { hidden: true, source: list(friday), rotate: true, sources: [on(list(friday), false), on('auto', false)] });
  // Changed last in the release that knows only one.
  assert.deepEqual(await restored({ hidden: false, source: 'first', sources: [on(catalog('old-addon'))] }), { hidden: false, source: 'first', rotate: true, sources: [on('first'), on(catalog('mine'), false), on('auto', false)] });
});

test('anything out of bounds is refused, and nothing of another account is touched', async t => {
  const { db, call } = await setUp(t);
  const refused = async (part, body, status = 400, options) => { const answer = await call('POST', `/api/restore/${part}`, body, options); assert.equal(answer.status, status, `${part} ${JSON.stringify(body).slice(0, 200)} ${JSON.stringify(answer.body)}`); return answer.body.error; };
  for (const version of [undefined, 0, 2, '1']) assert.equal(await refused('history', { version, items: [seen('tt1')] }), 'That file is from another version of Wadi.');
  for (const items of [undefined, {}, [], Array(501).fill(seen('tt1')), [seen('')], [seen('x'.repeat(513))], [seen('é'.repeat(501))], [seen('a\0b')], [seen('\ud800')], [seen('tt1', { at: 'yesterday' })], [seen('tt1', { position: -1 })], [seen('tt1', { position: 1e12 })], [seen('tt1', { watched: 'yes' })], [seen({ $ne: 1 })]]) await refused('history', { version: 1, items });
  await refused('profiles', { version: 1, items: [person('p', 'x'.repeat(41))] }); await refused('profiles', { version: 1, items: Array.from({ length: 51 }, (_, index) => person(`p${index}`, `P${index}`)) });
  await refused('lists', { version: 1, create: true, items: [{ id: 'l', name: 'a\0', description: null, at: day(1), changed: day(1) }] });
  await refused('player', { version: 1, items: [{ type: 'movie\0', id: 'tt1', value: {} }] });
  await refused('cleared', { version: 1, items: [{ show: 'tt1', video: 'é'.repeat(501), at: day(1) }] }); await refused('opened', { version: 1, items: [{ at: 'yesterday' }] });
  await refused('channels', { version: 1, items: Array(31).fill(channel('c', 'C')) });
  for (const part of ['lists', 'items', 'history', 'dismissals', 'cleared', 'opened', 'channels', 'settings', 'player']) await refused(part, { version: 1, items: [seen('tt1')] }, 404, { profile: 'other-a' });
  await refused('history', { version: 1, items: [seen('tt1', { title: 'x'.repeat(1_100_000) })] }, 413);
  // More than was asked for is not kept: not a role, not another owner.
  assert.equal((await call('POST', '/api/restore/history', { version: 1, role: 'admin', items: [{ ...seen('tt1'), user_id: 'other', profile_id: 'other-a', last_stream_url: 'https://x.example.test' }] })).status, 200);
  assert.deepEqual(await db.all('SELECT user_id,profile_id,last_stream_url FROM watch_states'), [{ user_id: 'u', profile_id: 'u-a', last_stream_url: null }]);
  assert.deepEqual(await db.all('SELECT DISTINCT role FROM users'), [{ role: 'member' }]);
});

test('a picture is never asked for inside a home', () => {
  for (const host of ['router', 'nas.lan', 'tv.local', 'wiki.internal', 'box.home.arpa', 'localhost.', '127.1', '2130706433', '192.168.1.1', '[::1]', '[::ffff:10.0.0.1]']) assert.equal(publicLink(`http://${host}/x.png`), false, host);
  for (const host of ['art.example.test', 'home.example.test', 'lan.example.test.', '93.184.215.14', '[2606:2800:21f:cb07::1]']) assert.equal(publicLink(`https://${host}/x.png`), true, host);
});

test('a large account comes out whole, without episode lists or anything that gives access', async t => {
  const { db, call } = await setUp(t);
  await db.run("INSERT INTO watch_states(id,user_id,profile_id,media_type,media_id) SELECT 'w'||n,'u','u-a','movie','tt'||n FROM generate_series(1,1001) n");
  await db.run("INSERT INTO lists(id,user_id,profile_id,name) VALUES('l','u','u-a','Saved')");
  await db.run("INSERT INTO list_items(id,list_id,user_id,profile_id,media_type,media_id,title,meta_json) VALUES('i','l','u','u-a','series','tt1','Show',?)", JSON.stringify({ name: 'Show', genres: ['Drama'], videos: [{ id: 'tt1:1:1' }] }));
  const { body } = await call('GET', '/api/account/export');
  assert.equal(new Set(body.watch_states.map(row => row.id)).size, 1001); assert.equal(body.version, 1); assert.equal(body.account.email, 'u@example.test');
  assert.deepEqual(JSON.parse(body.list_items[0].meta_json), { name: 'Show', genres: ['Drama'] });
  assert.deepEqual([body.invites, body.channel_places], [[], []]);
  assert.doesNotMatch(JSON.stringify(body), /password|token|role|code/);
});
