import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { shareOut } from './channels.js';
import { createApp } from './main.js';
import { testDatabase } from './test-database.js';

async function listen(server) { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return `http://127.0.0.1:${server.address().port}`; }
const DAY = 86400000, genres = ['Comedy', 'Horror', 'Western', 'Crime'];
const first = ['Amber', 'Birch', 'Cedar', 'Delta', 'Ember', 'Fjord', 'Grove', 'Heron', 'Inlet', 'Jetty'], last = ['Road', 'Street', 'Lane', 'Square', 'Hill', 'Bridge', 'Gate', 'Yard', 'Field', 'Quay', 'Park', 'Dock', 'Mews', 'Row', 'Way', 'Court'];
/** 160 films and 160 series: a quarter of each genre, every fifth one animated and from Japan. */
const meta = (type, index) => ({ id: `${type}-${index}`, type, name: `${first[index % 10]} ${last[Math.floor(index / 10)]}${type === 'movie' ? '' : ' Tales'}`, genres: [...index % 5 ? [] : ['Animation'], genres[index % 4]], country: index % 5 ? 'France' : 'Japan', cast: [index % 8 ? 'Bo Sample' : 'Ana Example'], imdbRating: '7.5', releaseInfo: String(1990 + index % 30), runtime: type === 'movie' ? '100 min' : '25 min', popularity: 500 - index });
const all = type => Array.from({ length: 160 }, (_, index) => meta(type, index));

async function harness(t) {
  let code; const calls = [], state = { down: false, more: [] };
  const { app, db } = createApp({ database: await testDatabase(t), allowPrivateAddons: true, sendVerificationEmail: async value => { code = value.code; } }), server = createServer(app), base = await listen(server);
  const extra = [{ name: 'genre', options: ['Animation', ...genres] }, { name: 'skip' }, { name: 'search' }];
  const upstream = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url.endsWith('/manifest.json')) return res.end(JSON.stringify({ id: 'p', name: 'P', version: '1', resources: ['catalog', 'meta'], types: ['movie', 'series'], catalogs: ['movie', 'series'].map(type => ({ type, id: 'top', name: 'Popular', extra })) }));
    calls.push(req.url);
    if (state.down) { res.writeHead(500); return res.end('{}'); }
    const [, kind, type, id, extras] = /\/(catalog|meta)\/(\w+)\/([^/]+?)(?:\/(.+))?\.json/.exec(req.url), asked = new URLSearchParams(extras);
    if (kind === 'meta') return res.end(JSON.stringify({ meta: { ...meta(type, Number(id.split('-')[1])), ...type === 'series' ? { videos: Array.from({ length: 6 }, (_, index) => ({ id: `${id}:${index}`, season: 1, episode: index + 1, title: `Part ${index + 1}`, released: '2015-01-01T00:00:00Z' })) } : {} } }));
    const found = [...state.more, ...all(type)].filter(item => item.type === type && (!asked.get('genre') || item.genres.includes(asked.get('genre'))) && (!asked.get('search') || item.cast.includes(asked.get('search')))), skip = Number(asked.get('skip') ?? 0);
    // Like the real thing, a search does not say who is in what.
    res.end(JSON.stringify({ metas: found.slice(skip, skip + 40).map(item => asked.get('search') ? { ...item, cast: undefined } : item) }));
  });
  const origin = await listen(upstream);
  t.after(async () => { for (const item of [server, upstream]) { item.closeAllConnections(); item.close(); } await db.close(); });
  let token;
  const request = async (path, method = 'GET', body, status = 200) => {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...token ? { Authorization: `Bearer ${token}` } : {} }, body: body && JSON.stringify(body) }), text = await response.text();
    assert.equal(response.status, status, `${method} ${path}: ${text}`);
    return text && response.status !== 204 ? JSON.parse(text) : null;
  };
  const pending = await request('/api/auth/register', 'POST', { email: 'mix@example.com', password: 'local-channel-test' }, 202);
  token = (await request('/api/auth/verify-email', 'POST', { challenge: pending.challenge, code })).token;
  await request('/api/addons/install', 'POST', { url: origin + '/manifest.json' }, 201);
  const refresh = async () => { for (let turn = 0; turn < 10; turn++) { const guide = await request('/api/channels/refresh', 'POST', {}); if (!guide.pending) return guide; } return assert.fail('channels never settled'); };
  const find = async (mix, keep) => { for (let turn = 0; turn < 10; turn++) { const found = await request('/api/channels/mix', 'POST', { mix, keep }); if (!found.pending) return found; } return assert.fail('the mix never settled'); };
  /** As if that much time went by for what is saved. */
  const wait = async ms => {
    const earlier = value => new Date(Date.parse(value) - ms).toISOString();
    for (const row of await db.all('SELECT * FROM catalog_snapshots')) await db.run('UPDATE catalog_snapshots SET fetched_at=?,attempted_at=? WHERE user_id=? AND addon_id=? AND media_type=? AND catalog_id=?', row.fetched_at && earlier(row.fetched_at), earlier(row.attempted_at), row.user_id, row.addon_id, row.media_type, row.catalog_id);
    for (const row of await db.all("SELECT id,config_json FROM channels WHERE kind='own'")) { const config = JSON.parse(row.config_json); await db.run('UPDATE channels SET config_json=? WHERE id=?', JSON.stringify({ ...config, sources: config.sources.map(item => item.at ? { ...item, at: earlier(item.at) } : item) }), row.id); }
  };
  return { db, calls, state, request, refresh, find, wait };
}
const anime = { kind: 'anime' }, genre = value => ({ kind: 'genre', value });
const source = (mix = {}, more = {}) => ({ list: 'mix:one', name: 'My mix', mix, ...more });
const channel = (sources, more = {}) => ({ name: 'Mine', number: 20, colour: 'blue', sources, order: 'shuffle', mode: 'going', timeZone: 'UTC', ...more });
const ids = titles => titles.map(title => title.id), number = id => Number(id.split('-')[1]);
const shape = item => item.items.map(programme => [programme.id, programme.media.id, programme.start]).slice(0, 5);

test('finds titles for the rules, reads few pages, and none the second time', async t => {
  const { calls, find, request } = await harness(t);
  const { titles, failed } = await find({ include: [anime] });
  assert.equal(titles.length, 24); assert.equal(failed, false);
  assert.ok(ids(titles).every(id => number(id) % 5 === 0), ids(titles).join());
  assert.ok(calls.length <= 8, `${calls.length} calls`); assert.ok(calls.every(url => url.includes('/catalog/')));
  calls.length = 0;
  assert.deepEqual((await find({ include: [anime] })).titles, titles);
  // Rules about titles already known cost nothing either.
  assert.ok((await find({ include: [anime, genre('comedy')] })).titles.every(title => number(title.id) % 20 === 0));
  const kept = titles.slice(0, 2), others = await find({ include: [anime], removed: [`${titles[5].type}:${titles[5].id}`], past: titles.slice(2).map(item => `${item.type}:${item.id}`) }, kept);
  assert.deepEqual(others.titles.slice(0, 2), kept); assert.ok(!ids(others.titles).includes(titles[5].id));
  // Showing others may take another page or two of each.
  assert.ok(calls.length <= 8, `${calls.length} calls`);
  await request('/api/channels/mix', 'POST', { mix: { include: Array(13).fill(anime) } }, 400);
});
test('one request reads a few pages at most, and the next ones go on from there', async t => {
  const { calls, request } = await harness(t);
  const mix = { include: ['comedy', 'horror', 'western', 'crime', 'animation'].map(genre), years: { from: 1990, to: 1990 } };
  let turns = 0, found;
  do { calls.length = 0; found = await request('/api/channels/mix', 'POST', { mix }); turns++; assert.ok(calls.length <= 6, `${calls.length} calls`); } while (found.pending && turns < 10);
  assert.ok(turns > 1); assert.equal(found.pending, 0); assert.ok(found.titles.length > 0);
  assert.ok(found.titles.every(title => title.releaseInfo === '1990'));
});
test('a person is found by name, and only titles they are in', async t => {
  const { find, calls } = await harness(t), { titles } = await find({ include: [{ kind: 'person', value: 'Ana Example' }] });
  assert.ok(titles.length > 6); assert.ok(ids(titles).every(id => number(id) % 8 === 0), ids(titles).join());
  assert.ok(calls.length <= 45, `${calls.length} calls`);
});
test('says so when no addon answers, and tries again soon', async t => {
  const { find, state, wait } = await harness(t);
  state.down = true;
  const none = await find({ include: [anime] }); assert.equal(none.failed, true); assert.deepEqual(none.titles, []);
  state.down = false; await wait(11000);
  assert.equal((await find({ include: [anime] })).titles.length, 24);
  assert.deepEqual((({ titles, failed }) => ({ titles, failed }))(await find({ include: [genre('nothing')] })), { titles: [], failed: false });
});
test('words come from what is known, without asking an addon', async t => {
  const { find, calls, request } = await harness(t);
  assert.deepEqual((await request('/api/channels/words')).genres, ['animation', 'comedy', 'horror', 'western', 'crime']);
  await find({ include: [anime] }); calls.length = 0;
  const words = await request('/api/channels/words');
  assert.ok(words.genres.includes('anime')); assert.ok(words.countries.includes('Japan')); assert.ok(words.people.includes('Bo Sample')); assert.ok(words.titles.some(title => title.id === 'series-0'));
  assert.equal(calls.length, 0);
});
test('words hold nothing another profile watched, and nothing for adults', async t => {
  const { db, request } = await harness(t), { user_id: user, id: profile } = await db.get('SELECT id,user_id FROM profiles LIMIT 1'), at = new Date().toISOString();
  await db.run("INSERT INTO profiles(id,user_id,name) VALUES('other',?,'Other')", user);
  for (const [id, who, genres] of [['mine', profile, ['drama']], ['theirs', 'other', ['drama']], ['late', profile, ['erotica']]]) {
    await db.run("INSERT INTO title_facts(user_id,media_type,media_id,facts_json,attempted_at) VALUES(?,'movie',?,?,?)", user, id, JSON.stringify({ type: 'movie', id, name: `Film ${id}`, genres }), at);
    await db.run("INSERT INTO watch_states(id,user_id,profile_id,media_type,media_id,watched,updated_at) VALUES(?,?,?,'movie',?,1,?)", id, user, who, id, at);
  }
  const words = await request('/api/channels/words');
  assert.deepEqual(ids(words.titles), ['mine']); assert.ok(!words.genres.includes('erotica'));
});
test('pages of many searches are not all kept, and one that failed is not asked again at once', async t => {
  const { db, calls, state, find, request } = await harness(t), row = await db.get('SELECT id,user_id,updated_at FROM addons LIMIT 1'), earlier = new Date(Date.now() - 60000).toISOString();
  const keep = (id, at) => db.run("INSERT INTO catalog_snapshots(user_id,addon_id,media_type,catalog_id,source_version,items_json,fetched_at,attempted_at) VALUES(?,?,'movie',?,?,'[]',?,?)", row.user_id, row.id, `top ? search=${id}`, row.updated_at, at, at);
  for (let index = 0; index < 90; index++) await keep(index, earlier);
  state.down = true; await find({ include: [genre('western')], type: 'movie' }); const asked = calls.length; assert.ok(asked > 0);
  await request('/api/channels/mix', 'POST', { mix: { include: [genre('western')], type: 'movie' } }); assert.equal(calls.length, asked);
  assert.equal((await db.get('SELECT count(*)::int AS n FROM catalog_snapshots')).n, 80);
});
test('seen films and dismissed titles stay out', async t => {
  const { db, find } = await harness(t), before = ids((await find({ include: [anime], type: 'movie' })).titles);
  const { user_id: user, id: profile } = await db.get('SELECT id,user_id FROM profiles LIMIT 1'), at = new Date().toISOString();
  await db.run("INSERT INTO watch_states(id,user_id,profile_id,media_type,media_id,watched,updated_at) VALUES('w1',?,?,'movie',?,1,?)", user, profile, before[0], at);
  await db.run("INSERT INTO pick_dismissals(profile_id,media_type,media_id,created_at) VALUES(?,'movie',?,?)", profile, before[1], at);
  const after = ids((await find({ include: [anime], type: 'movie' })).titles);
  assert.ok(!after.includes(before[0])); assert.ok(!after.includes(before[1]));
  assert.ok(ids((await find({ include: [anime], type: 'movie', seen: 'include' })).titles).includes(before[0]));
});

test('a saved mix plays its titles beside other things, and opening the guide neither changes it nor costs a call', async t => {
  const { calls, find, request, refresh } = await harness(t), { titles } = await find({ include: [anime] });
  const saved = await request('/api/channels', 'POST', channel([source({ include: [anime] }, { titles }), { type: 'movie', id: 'movie-1', name: 'Birch Road' }]), 201);
  assert.deepEqual(saved.sources[0].titles, titles); assert.ok(saved.sources[0].at);
  assert.ok(saved.items.every(item => item.media.id === 'movie-1' || ids(titles).includes(item.media.id)));
  const before = (await refresh()).channels.find(item => item.id === saved.id); calls.length = 0;
  for (let turn = 0; turn < 3; turn++) assert.deepEqual(shape((await refresh()).channels.find(item => item.id === saved.id)), shape(before));
  assert.equal(calls.length, 0);
  assert.deepEqual((await request(`/api/channels/${saved.id}`)).sources, saved.sources);
});
test('a mix saved before it was worked out is filled by the server', async t => {
  const { request, refresh } = await harness(t), body = channel([source({ include: [anime], pinned: [{ type: 'movie', id: 'movie-1', name: 'Birch Road' }] })]);
  const preview = await request('/api/channels/preview', 'POST', { ...body, seed: 'x' }); assert.ok(preview.items.length);
  const saved = await request('/api/channels', 'POST', body, 201); await refresh();
  const { sources: [mix] } = await request(`/api/channels/${saved.id}`);
  assert.equal(mix.titles.length, 24); assert.equal(mix.titles[0].id, 'movie-1'); assert.ok(mix.at);
});
test('new ones join after a week, while what is on stays on and pins and removals hold', async t => {
  const { calls, find, request, refresh, state, wait } = await harness(t), { titles } = await find({ include: [anime] });
  const mix = { include: [anime], pinned: [titles[0]], removed: ['movie:movie-155'] };
  const saved = await request('/api/channels', 'POST', channel([source(mix, { titles })]), 201); await refresh();
  const other = await request('/api/channels', 'POST', channel([source({ ...mix, fresh: false }, { titles, list: 'mix:two' })], { number: 21 }), 201);
  await wait(6 * DAY); await refresh(); assert.deepEqual((await request(`/api/channels/${saved.id}`)).sources[0].titles, titles);
  const before = (await refresh()).channels.find(item => item.id === saved.id);
  state.more = Array.from({ length: 10 }, (_, index) => ({ ...meta('series', 0), id: `series-${1000 + index * 5}`, name: `${first[index]} Premiere`, popularity: 900 }));
  await wait(DAY); calls.length = 0; const guide = await refresh(), after = guide.channels.find(item => item.id === saved.id), { sources: [next] } = await request(`/api/channels/${saved.id}`);
  const fresh = ids(next.titles).filter(id => !ids(titles).includes(id));
  assert.equal(next.titles.length, 24); assert.ok(fresh.length > 0 && fresh.length <= 6, fresh.join());
  assert.equal(next.titles[0].id, titles[0].id); assert.ok(!ids(next.titles).includes('movie-155')); assert.equal(next.mix.past.length, fresh.length);
  assert.deepEqual(shape(after)[0], shape(before)[0], 'what is on was not touched');
  assert.deepEqual((await request(`/api/channels/${other.id}`)).sources[0].titles, titles, 'unless it was asked not to');
  await refresh(); assert.deepEqual((await request(`/api/channels/${saved.id}`)).sources[0], next, 'and only once');
  assert.ok(calls.length <= 40, `${calls.length} calls`);
});
test('an addon that is down for the weekly look changes nothing', async t => {
  const { find, request, refresh, state, wait, db } = await harness(t), { titles } = await find({ include: [anime] });
  const saved = await request('/api/channels', 'POST', channel([source({ include: [anime] }, { titles })]), 201); await refresh();
  await db.run('DELETE FROM catalog_snapshots'); state.down = true; await wait(8 * DAY); const { sources } = await request(`/api/channels/${saved.id}`); await request('/api/channels/refresh', 'POST', {});
  assert.deepEqual((await request(`/api/channels/${saved.id}`)).sources, sources);
});

test('an app from before mixes shows one as a list and hands it back whole', async t => {
  const { find, request } = await harness(t), { titles } = await find({ include: [anime] });
  const saved = await request('/api/channels', 'POST', channel([source({ include: [anime], pinned: [titles[1]] }, { titles })]), 201);
  // Desktop 0.2.0 tells sources apart by `list`, and sends back what it was given with its own changes.
  const { sources, order, mode, timeZone, slots } = await request(`/api/channels/${saved.id}`), config = { sources, order, mode, timeZone, slots };
  assert.ok('list' in sources[0] && sources[0].name);
  assert.ok((await request('/api/channels/preview', 'POST', { ...config, seed: 'x', id: saved.id })).items.length);
  const renamed = await request(`/api/channels/${saved.id}`, 'PUT', { ...config, name: 'Renamed', number: 20, colour: 'pink' });
  assert.deepEqual(renamed.sources, saved.sources); assert.deepEqual(shape(renamed), shape(saved));
  // A server from before them would drop what it does not know. What is left plays nothing, and breaks nothing.
  const stripped = await request(`/api/channels/${saved.id}`, 'PUT', { ...config, sources: [{ list: sources[0].list, name: sources[0].name }, { type: 'movie', id: 'movie-1', name: 'Birch Road' }], name: 'Renamed', number: 20, colour: 'pink' });
  assert.ok(stripped.items.at(-1).media.id === 'movie-1');
});
test('limits: four mixes, 24 titles each, none in a time slot', async t => {
  const { find, request } = await harness(t), { titles } = await find({ include: [anime] }), mixes = count => Array.from({ length: count }, (_, index) => source({ include: [anime] }, { list: `mix:${index}`, titles }));
  await request('/api/channels', 'POST', channel(mixes(5)), 400);
  await request('/api/channels', 'POST', channel([source({}, { titles: [...titles, titles[0]] })]), 400);
  await request('/api/channels', 'POST', channel(mixes(4)), 201);
  const slot = { id: 's', days: [0], start: '20:00', count: 1, order: 'inOrder', sources: [source({ include: [anime] }, { titles })] };
  await request('/api/channels', 'POST', channel(mixes(1), { number: 22, slots: [slot] }), 400);
});
test('with more titles than a channel plays, every source of one with a mix has its share', () => {
  const group = (name, count) => Array.from({ length: count }, (_, index) => ({ type: 'movie', id: `${name}${index}` })), count = (titles, name) => titles.filter(title => title.id.startsWith(name)).length;
  const shared = shareOut([group('a', 24), group('b', 24), group('c', 24), group('d', 1)], 50, true);
  assert.equal(shared.length, 50); assert.deepEqual(['a', 'b', 'c', 'd'].map(name => count(shared, name)), [17, 16, 16, 1]); assert.equal(shared[17].id, 'b0');
  assert.deepEqual(shareOut([group('a', 60), group('b', 5)], 50, false), group('a', 50), 'one without a mix plays what it did');
  assert.equal(shareOut([group('a', 24), group('a', 24)], 50, true).length, 24);
});
test('keeping a made for you channel keeps its titles and the rules behind them', async t => {
  const { request, refresh } = await harness(t), ready = (await refresh()).channels.filter(item => item.kind === 'ready' && !item.forYou)[0];
  const kept = await request(`/api/channels/${ready.id}/keep`, 'POST', { timeZone: 'UTC' }); assert.equal(kept.kind, 'own');
  assert.deepEqual(shape(kept)[0], shape(ready)[0]); assert.deepEqual(kept.items.slice(0, 5).map(item => item.media.id), ready.items.slice(0, 5).map(item => item.media.id));
  const { sources } = await request(`/api/channels/${ready.id}`);
  assert.equal(sources.length, 1); assert.ok(sources[0].mix.include.length || sources[0].mix.type === 'movie'); assert.ok(sources[0].titles.length >= 4);
});
test('more like a title: telling genres only, not itself, nothing seen or dismissed, and few calls', async t => {
  const { db, calls, request } = await harness(t), like = (id, type = 'movie') => request(`/api/titles/${type}/${id}/similar?day=2026-01-10`);
  const { items } = await like('movie-6');
  assert.ok(items.length > 6 && items.length <= 14, `${items.length} titles`); assert.ok(!ids(items).includes('movie-6'));
  // movie-6 is a western, and nothing here is one without saying so.
  assert.ok(ids(items).every(id => number(id) % 4 === 2), ids(items).join());
  assert.ok(items.every(item => item.name && !('cast' in item) && !('genres' in item)));
  assert.ok(calls.length <= 5, `${calls.length} calls`); calls.length = 0;
  assert.deepEqual((await like('movie-6')).items, items); assert.equal(calls.length, 0);
  const { user_id: user, id: profile } = await db.get('SELECT id,user_id FROM profiles LIMIT 1'), at = new Date().toISOString(), films = items.filter(item => item.type === 'movie');
  await db.run("INSERT INTO watch_states(id,user_id,profile_id,media_type,media_id,watched,updated_at) VALUES('w1',?,?,'movie',?,1,?)", user, profile, films[0].id, at);
  await db.run("INSERT INTO pick_dismissals(profile_id,media_type,media_id,created_at) VALUES(?,'movie',?,?)", profile, films[1].id, at);
  const after = ids((await like('movie-6')).items); assert.ok(!after.includes(films[0].id)); assert.ok(!after.includes(films[1].id));
});
test('nothing like a title when nothing is known about it or no addon answers', async t => {
  const { state, request, calls } = await harness(t); state.down = true;
  assert.deepEqual(await request('/api/titles/movie/movie-6/similar'), { items: [] }); assert.ok(calls.length <= 2, `${calls.length} calls`);
  await request('/api/titles/channel/one/similar', 'GET', undefined, 400);
});
test('what someone is in: a few lookups at a time, seen ones too, and free the second time', async t => {
  const { db, calls, request } = await harness(t), ask = name => request(`/api/people/${encodeURIComponent(name)}/titles?day=2026-01-10`);
  const { user_id: user, id: profile } = await db.get('SELECT id,user_id FROM profiles LIMIT 1');
  await db.run("INSERT INTO watch_states(id,user_id,profile_id,media_type,media_id,watched,updated_at) VALUES('w1',?,?,'movie','movie-0',1,?)", user, profile, new Date().toISOString());
  let turns = 0, found, before = -1;
  do { calls.length = 0; found = await ask('Ana Example'); turns++; assert.ok(calls.length <= 8, `${calls.length} calls`); assert.ok(found.items.length >= before); before = found.items.length; } while (found.pending && turns < 8);
  assert.equal(found.pending, 0); assert.ok(turns > 1); assert.ok(found.items.length > 6);
  assert.ok(ids(found.items).every(id => number(id) % 8 === 0), ids(found.items).join()); assert.ok(ids(found.items).includes('movie-0'));
  const years = found.items.map(item => Number(item.releaseInfo)); assert.deepEqual(years, years.toSorted((a, b) => b - a));
  calls.length = 0; assert.deepEqual((await ask('Ana Example')).items, found.items); assert.equal(calls.length, 0);
  assert.deepEqual(await ask('Nobody Here'), { items: [], pending: 0, failed: false });
  await request(`/api/people/${'x'.repeat(400)}/titles`, 'GET', undefined, 400);
});
test('looking people up keeps no episode lists, and forgets titles nobody here ever watched or saved', async t => {
  const { db, state, request } = await harness(t), { user_id: user, id: profile } = await db.get('SELECT id,user_id FROM profiles LIMIT 1'), old = new Date(0).toISOString();
  await db.run("INSERT INTO title_facts(user_id,media_type,media_id,facts_json,attempted_at) SELECT ?,'movie','passing-'||n,NULL,? FROM generate_series(1,1200) n", user, old);
  await db.run("INSERT INTO watch_states(id,user_id,profile_id,media_type,media_id,watched,updated_at) VALUES('w1',?,?,'movie','passing-7',1,?)", user, profile, old);
  await db.run("INSERT INTO pick_dismissals(profile_id,media_type,media_id,created_at) VALUES(?,'movie','passing-8',?)", profile, old);
  // Another addon spells the name with a letter and an accent.
  state.more = [{ ...meta('movie', 500), name: 'One Only', cast: ['Zoë Example'] }];
  await db.run("INSERT INTO title_facts(user_id,media_type,media_id,facts_json,attempted_at) VALUES(?,'movie','movie-500',?,?)", user, JSON.stringify({ ...meta('movie', 500), name: 'One Only', imdbRating: undefined, cast: ['Zoë Example'.normalize('NFD')] }), new Date().toISOString());
  assert.deepEqual(ids((await request(`/api/people/${encodeURIComponent('Zoë Example')}/titles`)).items), ['movie-500']);
  await request('/api/people/Ana%20Example/titles');
  const kept = ids(await db.all('SELECT media_id AS id FROM title_facts WHERE user_id=?', user));
  assert.equal(kept.length, 1002); for (const id of ['passing-7', 'passing-8', 'movie-500']) assert.ok(kept.includes(id), id);
  assert.equal((await db.all('SELECT 1 FROM episode_catalogs')).length, 0);
});
test('a title page asks only for whoever is signed in', async t => {
  const { app, db } = createApp({ database: await testDatabase(t) }), server = createServer(app), base = await listen(server);
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
  for (const path of ['titles/movie/one/similar', 'people/Ana/titles']) assert.equal((await fetch(`${base}/api/${path}`)).status, 401);
});
