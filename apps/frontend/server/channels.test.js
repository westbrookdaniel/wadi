import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import pg from 'pg';
import { createApp } from './main.js';
import { readyChannels } from './ready-channels.js';
import { testDatabase, testInvite } from './test-database.js';

async function listen(server) { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return `http://127.0.0.1:${server.address().port}`; }
const genres = ['Western', 'Comedy', 'Horror', 'Crime'];
const words = ['Amber', 'Birch', 'Cedar', 'Delta', 'Ember', 'Fjord', 'Grove', 'Heron', 'Inlet', 'Jetty', 'Kiln', 'Larch', 'Mill', 'North', 'Opal', 'Pine', 'Quay', 'Reed', 'Slate', 'Thorn', 'Umber', 'Vale', 'Wharf', 'Yarrow'];
const meta = (type, index) => ({ id: `${type}-${index}`, type, name: `${words[index]} ${type === 'movie' ? 'Road' : 'Street'}`, genres: [genres[index % 4]], imdbRating: String(7 + index % 3), releaseInfo: '2015', runtime: type === 'movie' ? '100 min' : '30 min', background: 'https://img.example/x.jpg' });
const videos = count => Array.from({ length: count }, (_, index) => ({ id: `ep-${index + 1}`, season: 1 + Math.floor(index / 5), episode: 1 + index % 5, title: `Part ${index + 1}`, released: '2015-01-01T00:00:00Z' }));

const password = 'local-channel-test';
async function harness(t, { fail = () => false, size = () => 24, before = async () => {} } = {}) {
  let code; const calls = [], options = { database: await testDatabase(t), allowPrivateAddons: true, sendVerificationEmail: async value => { code = value.code; } };
  const { app, db } = createApp(options), server = createServer(app), base = await listen(server);
  // The same database behind another server process.
  const other = createApp(options), twin = createServer(other.app), twinBase = await listen(twin);
  const upstream = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url.endsWith('/manifest.json')) return res.end(JSON.stringify({ id: 'p', name: 'P', version: '1', resources: ['catalog', 'meta', 'stream'], types: ['movie', 'series'], catalogs: [{ type: 'movie', id: 'top' }, { type: 'series', id: 'top' }] }));
    calls.push(req.url); await before(req.url);
    const [, kind, type, id] = /\/(catalog|meta|stream)\/(\w+)\/(.+)\.json/.exec(req.url);
    if (fail(kind, id)) { res.writeHead(500); return res.end('{}'); }
    const index = Number(id.split('-')[1]);
    res.end(JSON.stringify(kind === 'catalog' ? { metas: Array.from({ length: size() }, (_, item) => meta(type, item)) } : { meta: { ...meta(type, index), ...(type === 'series' ? { videos: videos(10).map(video => ({ ...video, id: `${id}:${video.id}` })) } : {}) } }));
  });
  const origin = await listen(upstream);
  t.after(async () => { for (const item of [server, twin, upstream]) { item.closeAllConnections(); item.close(); } await db.close(); await other.db.close(); });
  const invite = await testInvite(db);
  const account = async email => {
    let token, profile;
    const request = async (path, method = 'GET', body, status = 200, at = base) => {
      const response = await fetch(at + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(profile ? { 'X-Wadi-Profile': profile } : {}) }, body: body && JSON.stringify(body) });
      const text = await response.text(); assert.equal(response.status, status, `${method} ${path}: ${text}`);
      return text && response.status !== 204 ? JSON.parse(text) : null;
    };
    const pending = await request('/api/auth/register', 'POST', { email, password, invite }, 202);
    const auth = await request('/api/auth/verify-email', 'POST', { challenge: pending.challenge, code }); token = auth.token;
    await request('/api/addons/install', 'POST', { url: origin + '/manifest.json' }, 201);
    return { request, elsewhere: (path, method, body, status) => request(path, method, body, status, twinBase), main: auth.active_profile_id, as: id => { profile = id; },
      settle: async () => { let result; for (let turn = 0; turn < 8; turn++) { result = await request('/api/channels/refresh', 'POST', {}); if (!result.pending) return result; } return assert.fail('channels never settled'); } };
  };
  return { db, calls, account };
}
const source = (type, index, more = {}) => ({ type, id: `${type}-${index}`, name: meta(type, index).name, ...more });
const channel = (more = {}) => ({ name: 'Comfort', number: 20, colour: 'coral', sources: [source('series', 1), source('series', 5)], order: 'inOrder', mode: 'going', timeZone: 'Europe/London', slots: [], ...more });
const onNow = view => view.items.find(item => item.end > Date.now() / 1000);
// A guide ends 12 hours after the request, so one asked for a second later can have one more item at the end.
const shape = view => view.items.filter(item => item.start < view.items[0].start + 11 * 3600).map(item => [item.id, item.video, item.start]);

test('ready channels: general ones for someone new, For You first, few addon calls, none for the guide itself', async t => {
  const { calls, account } = await harness(t);
  const { request, settle } = await account('ready@example.com');
  assert.deepEqual((await request('/api/channels')).channels, []);
  assert.equal(calls.length, 0);
  const guide = await settle();
  assert.deepEqual(guide.channels.map(item => [item.number, item.kind]), [[1, 'ready'], [2, 'ready'], [3, 'ready'], [4, 'ready']]);
  assert.equal(guide.channels[0].name, 'For You');
  assert.deepEqual(guide.channels.slice(1).map(item => item.name), ['Films', 'Comedy', 'Crime']);
  for (const item of guide.channels) {
    assert.ok(onNow(item), item.name);
    for (let index = 1; index < item.items.length; index++) assert.equal(item.items[index].start, item.items[index - 1].end);
  }
  assert.ok(calls.every(url => !url.includes('/stream/')), 'channels never ask for streams');
  assert.ok(calls.length <= 40, `${calls.length} calls`);
  calls.length = 0;
  const again = await settle();
  assert.deepEqual(again.channels.slice(1).map(shape), guide.channels.slice(1).map(shape));
  assert.equal(calls.length, 0);
});

test('For You starts from the beginning, follows shows under way, and swaps its pick on request only', async t => {
  const { db, account } = await harness(t);
  const { request, settle } = await account('foryou@example.com');
  await request('/api/watch-state', 'PUT', { media_type: 'series', media_id: 'series-0', video_id: 'series-0:ep-3', watched: true });
  const forYou = (await settle()).channels[0], first = onNow(forYou);
  assert.equal(first.video, 'series-0:ep-4');
  assert.equal(first.reason, 'Next in a show you’re watching');
  assert.ok(Math.abs(first.start - Date.now() / 1000) < 3);
  const swapped = await request(`/api/channels/${forYou.id}/something-else`, 'POST', {});
  assert.notEqual(swapped.items[0].media.id, 'series-0');
  assert.ok(!swapped.items.some(item => item.media.id === 'series-0'));
  assert.equal((await settle()).channels[0].items[0].video, swapped.items[0].video);
  // Once it has begun, new viewing changes what is next but not what is on.
  await request(`/api/channels/${forYou.id}/playing`, 'PUT', { item: swapped.items[0].id, position: 600 });
  await request('/api/watch-state', 'PUT', { media_type: 'series', media_id: 'series-9', video_id: 'series-9:ep-1', watched: true });
  const after = (await settle()).channels[0];
  assert.equal(after.items[0].video, swapped.items[0].video);
  assert.ok(Math.abs(Date.now() / 1000 - after.items[0].start - 600) < 5);
  assert.equal(after.items[1].video, 'series-9:ep-2');
  assert.equal((await request('/api/continue-watching')).items.length, 0);
  assert.equal((await db.all('SELECT 1 FROM watch_states')).length, 2);
  // Removing a show from Continue Watching takes it off the channel too.
  await request('/api/watch-progress', 'PUT', { media_type: 'series', media_id: 'series-9', video_id: 'series-9:ep-4', position_seconds: 90, duration_seconds: 1500 });
  assert.equal((await settle()).channels[0].items[1].video, 'series-9:ep-2');
  await request('/api/continue-watching/dismissed', 'PUT', { media_type: 'series', media_id: 'series-9', video_id: 'series-9:ep-4', dismissed: true }, 204);
  const removed = (await settle()).channels[0];
  assert.equal(removed.items[0].video, swapped.items[0].video);
  assert.ok(!removed.items.some(item => item.media.id === 'series-9'));
});

test('own channels: create, preview what will be saved, edit without touching what is on, reshuffle, delete', async t => {
  const { account } = await harness(t);
  const { request, settle } = await account('own@example.com');
  const input = channel({ order: 'shuffle', slots: [{ id: 'late', sources: [source('movie', 2)], days: [0, 1, 2, 3, 4, 5, 6], start: '20:30', count: 1, order: 'inOrder' }] });
  const preview = await request('/api/channels/preview', 'POST', { ...input, seed: 'abc' });
  assert.deepEqual(preview.titles.map(item => item.seasons), [[1, 2], [1, 2], []]);
  assert.ok(preview.slots[0].times.length >= 6 && preview.slots[0].times.every(time => time.end - time.start === 6000));
  const saved = await request('/api/channels', 'POST', { ...input, seed: 'abc' }, 201);
  assert.deepEqual(saved.items.slice(0, 5).map(item => item.video), preview.items.slice(0, 5).map(item => item.video));
  assert.equal(saved.items[0].label, `S${saved.items[0].season} E${1 + (Number(saved.items[0].video.split('-')[2]) - 1) % 5}`);
  await request('/api/channels', 'POST', input, 409);
  const [current] = saved.items;
  const edited = await request(`/api/channels/${saved.id}`, 'PUT', channel({ name: 'Cosy', sources: [source('series', 5, { seasons: [2] })] }));
  assert.equal(edited.name, 'Cosy');
  assert.deepEqual([edited.items[0].id, edited.items[0].video, edited.items[0].start], [current.id, current.video, current.start]);
  assert.deepEqual(edited.items.slice(1, 4).map(item => item.video), ['series-5:ep-6', 'series-5:ep-7', 'series-5:ep-8']);
  const renamed = await request(`/api/channels/${saved.id}`, 'PUT', channel({ name: 'Cosier', sources: [source('series', 5, { seasons: [2] })] }));
  assert.deepEqual(shape(renamed), shape(edited));
  const shuffled = await request(`/api/channels/${saved.id}`, 'PUT', channel({ order: 'shuffle' })), again = await request(`/api/channels/${saved.id}/reshuffle`, 'POST', {});
  assert.deepEqual(shape(again)[0], shape(shuffled)[0]);
  assert.notDeepEqual(shape(again), shape(shuffled));
  assert.deepEqual(shape((await settle()).channels.at(-1)), shape(again));
  await request(`/api/channels/${saved.id}`, 'DELETE', undefined, 204);
  await request(`/api/channels/${saved.id}`, 'GET', undefined, 404);
});

test('a channel that waits resumes where it was left, and never writes watch history', async t => {
  const { db, account } = await harness(t);
  const { request } = await account('waits@example.com');
  const saved = await request('/api/channels', 'POST', channel({ mode: 'waits' }), 201), [first, second] = saved.items;
  const played = await request(`/api/channels/${saved.id}/playing`, 'PUT', { item: first.id, position: 700, duration: 1500 });
  assert.ok(Math.abs(Date.now() / 1000 - played.items[0].start - 700) < 3);
  assert.equal(played.items[0].end - played.items[0].start, 1500);
  assert.ok(Math.abs(Date.now() / 1000 - (await request(`/api/channels/${saved.id}`)).items[0].start - 700) < 3);
  const next = await request(`/api/channels/${saved.id}/playing`, 'PUT', { item: first.id, position: 1500, ended: true });
  assert.equal(next.items.find(item => item.id === second.id).start, next.items.at(0).start);
  assert.ok(Math.abs(next.items[0].start - Date.now() / 1000) < 3);
  assert.equal((await db.all('SELECT 1 FROM watch_states')).length, 0);
});

test('a real length moves later programmes on a channel that keeps going, for this account only', async t => {
  const { account } = await harness(t);
  const { request } = await account('length@example.com');
  const saved = await request('/api/channels', 'POST', channel(), 201), [first, second] = saved.items;
  const timed = await request(`/api/channels/${saved.id}/playing`, 'PUT', { item: first.id, position: 5, duration: 1500 });
  assert.equal(timed.items[1].id, second.id);
  assert.equal(timed.items[1].start, first.start + 1500);
  // A second channel already knows.
  const other = await request('/api/channels', 'POST', channel({ number: 21, sources: [source('series', 1)] }), 201);
  assert.equal(other.items[0].end - other.items[0].start, 1500);
  const stranger = await account('stranger@example.com');
  const theirs = await stranger.request('/api/channels', 'POST', channel({ sources: [source('series', 1)] }), 201);
  assert.equal(theirs.items[0].end - theirs.items[0].start, 1800);
});

test('where I’m up to follows what this profile finishes', async t => {
  const { account } = await harness(t);
  const { request, settle } = await account('upto@example.com');
  await request('/api/watch-state', 'PUT', { media_type: 'series', media_id: 'series-1', video_id: 'series-1:ep-4', watched: true });
  const saved = await request('/api/channels', 'POST', channel({ order: 'upTo', sources: [source('series', 1)] }), 201);
  assert.deepEqual(saved.items.slice(0, 2).map(item => item.video), ['series-1:ep-5', 'series-1:ep-6']);
  await request('/api/watch-state', 'PUT', { media_type: 'series', media_id: 'series-1', video_id: 'series-1:ep-7', watched: true });
  assert.deepEqual((await settle()).channels.at(-1).items.slice(0, 2).map(item => item.video), ['series-1:ep-5', 'series-1:ep-8']);
});

test('episodes this profile has watched or begun are marked, everywhere a channel is given', async t => {
  const { account } = await harness(t);
  const { request, as, main } = await account('seen@example.com');
  await request('/api/watch-state', 'PUT', { media_type: 'series', media_id: 'series-1', video_id: 'series-1:ep-1', watched: true });
  await request('/api/watch-progress', 'PUT', { media_type: 'series', media_id: 'series-1', video_id: 'series-1:ep-2', position_seconds: 300, duration_seconds: 1800, watched: false });
  const saved = await request('/api/channels', 'POST', channel({ sources: [source('series', 1)] }), 201), marks = view => view.items.slice(0, 3).map(item => item.seen);
  assert.deepEqual(marks(saved), [true, true, undefined]);
  assert.deepEqual(marks((await request('/api/channels')).channels.at(-1)), [true, true, undefined]);
  assert.deepEqual(marks(await request(`/api/channels/${saved.id}`)), [true, true, undefined]);
  // Another profile's preview of the same show knows nothing of it.
  const other = await request('/api/profiles', 'POST', { name: 'Other', avatar_key: 'avatar-1' }, 201);
  as(other.id); const { name, number, colour, ...draft } = channel({ sources: [source('series', 1)], seed: 'one' });
  assert.ok((await request('/api/channels/preview', 'POST', draft)).items.every(item => !item.seen)); as(main);
});

test('an episode saved under the id another addon gives it is marked too, and the other ids stay here', async t => {
  const { db, account } = await harness(t);
  const { request } = await account('aliases@example.com');
  const second = (await request('/api/addons')).items[0].source_url.replace('/manifest.json', '/second/manifest.json');
  const addon = await request('/api/addons/install', 'POST', { url: second }, 201);
  await request('/api/episodes/series/series-1');
  await db.run("UPDATE episode_catalogs SET episodes_json=REPLACE(episodes_json,'series-1:ep-','second:') WHERE addon_id=? AND media_id='series-1'", addon.id);
  await request('/api/watch-state', 'PUT', { media_type: 'series', media_id: 'series-1', video_id: 'series-1:ep-1', watched: true });
  await request('/api/watch-state', 'PUT', { media_type: 'series', media_id: 'series-1', video_id: 'second:2', watched: true });
  const saved = await request('/api/channels', 'POST', channel({ sources: [source('series', 1)] }), 201);
  assert.deepEqual(saved.items.slice(0, 3).map(item => item.seen), [true, true, undefined]);
  assert.ok(saved.items.every(item => !('also' in item)));
});

test('channels belong to one profile, follow its switch, respect limits, and go with it', async t => {
  const { db, calls, account } = await harness(t);
  const owner = await account('owner@example.com'), other = await account('other@example.com');
  const saved = await owner.request('/api/channels', 'POST', channel(), 201);
  await other.request(`/api/channels/${saved.id}`, 'GET', undefined, 404);
  await other.request(`/api/channels/${saved.id}`, 'DELETE', undefined, 404);
  const second = await owner.request('/api/profiles', 'POST', { name: 'Second', avatar_key: 'avatar-1' }, 201);
  owner.as(second.id);
  for (const [path, method] of [['', 'GET'], ['', 'PUT'], ['', 'DELETE'], ['/playing', 'PUT'], ['/reshuffle', 'POST'], ['/keep', 'POST']]) await owner.request(`/api/channels/${saved.id}${path}`, method, method === 'GET' ? undefined : path === '/playing' ? { item: 1, position: 1 } : channel(), 404);
  const layout = await owner.request('/api/settings/browse-layout');
  await owner.request('/api/settings/browse-layout', 'PUT', { ...layout, hero: { hidden: false, source: 'first', rotate: true }, madeForYou: { search: false, channels: false } });
  calls.length = 0;
  const off = await owner.request('/api/channels/refresh', 'POST', {});
  assert.deepEqual([off.ready, off.channels.length, calls.length], [false, 0, 0]);
  await owner.request('/api/channels', 'POST', channel({ number: 7 }), 201);
  assert.deepEqual((await owner.settle()).channels.map(item => item.number), [7]);
  owner.as(owner.main);
  const main = await owner.settle();
  assert.deepEqual([main.ready, main.channels.length], [true, 5]);
  // Ready channels are there to keep, not to edit.
  const ready = main.channels[1];
  await owner.request(`/api/channels/${ready.id}`, 'DELETE', undefined, 400);
  assert.equal((await owner.request(`/api/channels/${ready.id}/keep`, 'POST', { timeZone: 'Europe/London' })).kind, 'own');
  const mine = await owner.request(`/api/channels/${main.channels[0].id}/keep`, 'POST', {}, 201);
  assert.deepEqual([mine.name, mine.mode, mine.number], ['My picks', 'waits', 5]);
  assert.deepEqual((await owner.settle()).channels.filter(item => item.kind === 'own').map(item => item.number), [2, 5, 20]);
  for (const [bad, status] of [[{ sources: [] }, 400], [{ sources: Array(51).fill(source('movie', 1)) }, 400], [{ timeZone: 'Nowhere/Here' }, 400], [{ slots: [{ id: 'x', sources: [source('movie', 1)], days: [7], start: '20:30', count: 1, order: 'shuffle' }] }, 400]]) await owner.request('/api/channels', 'POST', channel({ number: 99, ...bad }), status);
  await db.run("INSERT INTO channels(id,user_id,profile_id,kind,number,name,colour,config_json,updated_at) SELECT 'n'||n,user_id,profile_id,'own',100+n,'x','teal',config_json,updated_at FROM channels, generate_series(1,27) n WHERE id=?", saved.id);
  assert.match((await owner.request('/api/channels', 'POST', channel({ number: 99 }), 400)).error, /up to 30/);
  owner.as(undefined);
  await owner.request(`/api/profiles/${owner.main}`, 'DELETE', undefined, 204);
  assert.deepEqual((await db.all('SELECT profile_id,number FROM channels')).map(row => row.number), [7]);
  assert.equal((await db.all('SELECT 1 FROM channel_schedules')).length, 1);
});

test('watchlists, missing addons and slow titles still leave a working channel', async t => {
  const { account } = await harness(t, { fail: (kind, id) => kind === 'meta' && id === 'series-3' });
  const { request } = await account('gaps@example.com');
  const list = (await request('/api/lists')).items[0];
  await request(`/api/lists/${list.id}/items`, 'POST', { media_type: 'series', media_id: 'series-5', title: 'Fjord Street' }, 201);
  const saved = await request('/api/channels', 'POST', channel({ sources: [{ list: list.id, name: 'Saved' }, source('series', 3), source('movie', 200)] }), 201);
  assert.deepEqual([...new Set(saved.items.map(item => item.media.id))], ['series-5', 'movie-200']);
  assert.equal(saved.items[1].end - saved.items[1].start, 6000);
  const empty = await request('/api/channels', 'POST', channel({ number: 21, sources: [source('series', 3)] }), 201);
  assert.deepEqual(empty.items, []);
});

test('ready channels come from what is watched most', () => {
  const candidates = ['movie', 'series'].flatMap(type => Array.from({ length: 24 }, (_, index) => ({ facts: { ...meta(type, index), year: 2015, rating: 8, cast: [], directors: [], genres: [genres[index % 4].toLowerCase()], runtime: type === 'movie' ? 100 : 30 }, position: index, size: 24, rated: true })));
  const seen = (genre, type, runtime) => ({ signal: type === 'movie' ? 'finished' : 'watched', episodes: 8, at: '2030-01-01T00:00:00Z', facts: { id: genre, type, name: genre, genres: [genre], cast: [], directors: [], runtime } });
  const make = history => readyChannels({ candidates, history, exclude: new Set(), seed: 'p', day: '2030-01-02' }).map(item => item.name);
  assert.deepEqual(make([]), ['Films', 'Comedy', 'Crime']);
  assert.deepEqual(make([seen('horror', 'series', 28), seen('horror', 'series', 25), seen('western', 'movie', 120)].map((item, index) => ({ ...item, facts: { ...item.facts, id: `x${index}` } }))).slice(0, 2), ['Short episodes', 'Horror']);
});

test('ready channels past the usual kinds have sensible names, and leave the thin ones for last', () => {
  const kinds = ['adult', 'news', 'talk-show', 'talk show', 'reality-tv', 'game-show', 'short', 'tv movie', 'film-noir', 'war', 'n', 'a genre with a name that is much too long for a channel'];
  const candidates = kinds.flatMap((genre, kind) => Array.from({ length: 5 }, (_, index) => ({ facts: { id: `${kind}-${index}`, type: 'series', name: `${words[index]} ${genre}`, genres: [genre], year: 2015, runtime: 60 }, position: index, size: 5, rated: false })));
  const made = more => readyChannels({ candidates, history: [], exclude: new Set(), seed: 'p', day: '2030-01-02', count: 30, ...more });
  assert.deepEqual(made().map(item => item.name), ['Film noir', 'Shorts', 'TV films', 'War', 'Game shows', 'News', 'Reality', 'Talk shows']);
  assert.deepEqual(made({ skip: ['genre:war', 'genre:talk-show'] }).map(item => item.name), ['Film noir', 'Shorts', 'TV films', 'Game shows', 'News', 'Reality']);
  // What is on another channel comes only when there is nothing else.
  const elsewhere = new Set(['8-0', '8-1'].map(id => `series:${id}`));
  assert.equal(made({ elsewhere })[0].titles.length, 5);
  assert.equal(made({ elsewhere: new Set(['series:8-0']) })[0].titles.length, 4);
});

test('picks and channels are in the account export, and go with their profile or account', async t => {
  const { db, account } = await harness(t);
  const { request, settle, as, main } = await account('leaving@example.com');
  const stranger = await account('staying@example.com');
  const fill = async who => {
    await who.settle();
    await who.request('/api/channels', 'POST', channel({ name: 'Mine' }), 201);
    await who.request('/api/picks/dismissals/movie/movie-3', 'PUT', undefined, 204);
    const { channels } = await who.settle(), on = channels[0].items[0];
    await who.request(`/api/channels/${channels[0].id}/playing`, 'PUT', { item: on.id, position: 60, duration: 1500 });
  };
  const tables = ['title_facts', 'catalog_snapshots', 'measured_lengths', 'profile_picks', 'pick_dismissals', 'channels', 'channel_schedules'];
  const counts = async () => Object.fromEntries(await Promise.all(tables.map(async table => [table, (await db.get(`SELECT count(*)::int AS n FROM ${table}`)).n])));
  await fill(stranger); const theirs = await counts();
  assert.ok(Object.values(theirs).every(Boolean), JSON.stringify(theirs));
  const second = await request('/api/profiles', 'POST', { name: 'Second' }, 201);
  await fill({ request, settle }); const one = await counts();
  as(second.id); await fill({ request, settle });

  const exported = await request('/api/account/export');
  assert.deepEqual([exported.channels.filter(item => item.name === 'Mine').length, exported.pick_dismissals.length, exported.profile_picks.length], [2, 2, 2]);
  assert.ok([...exported.channels, ...exported.pick_dismissals, ...exported.profile_picks].every(row => [main, second.id].includes(row.profile_id)));

  as(undefined); await request(`/api/profiles/${second.id}`, 'DELETE', undefined, 204);
  const left = await counts();
  // What addons say about a title, and its real length, belong to the account and are shared by its profiles.
  for (const table of tables.slice(3)) assert.equal(left[table], one[table], `${table}: only the other profile’s are left`);
  await request('/api/account', 'DELETE', { email: 'leaving@example.com', password });
  assert.deepEqual(await counts(), theirs, 'another account keeps everything');
});

test('a programme id never means something else after an edit', async t => {
  const { account } = await harness(t), { request } = await account('a@example.com');
  const saved = await request('/api/channels', 'POST', channel(), 201), second = saved.items[1];
  const edited = await request(`/api/channels/${saved.id}`, 'PUT', channel({ sources: [source('movie', 2)] }));
  const clash = edited.items.find(i => i.id === second.id);
  assert.ok(!clash || clash.video === second.video, `id ${second.id} was ${second.video}, now ${clash?.media.id}`);
});

test('the end of a programme is not lost when the schedule is saved at the same moment', async t => {
  const { db, account } = await harness(t), { request } = await account('a@example.com');
  const saved = await request('/api/channels', 'POST', channel({ mode: 'waits' }), 201), first = saved.items[0];
  // Someone else saves between this request's read and write.
  await db.run(`CREATE FUNCTION bump() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN UPDATE channel_schedules SET revision=revision+1; RETURN NEW; END $$`);
  await db.run('CREATE TRIGGER bump AFTER INSERT ON measured_lengths FOR EACH ROW EXECUTE FUNCTION bump()');
  const next = await request(`/api/channels/${saved.id}/playing`, 'PUT', { item: first.id, position: 1500, duration: 1500, ended: true });
  assert.notEqual(next.items[0].id, first.id);
});

test('a hidden ready channel gives up its number', async t => {
  const { account } = await harness(t), { request, settle } = await account('a@example.com');
  await settle();
  await request('/api/settings/browse-layout', 'PUT', { ...await request('/api/settings/browse-layout'), madeForYou: { search: true, channels: false } });
  await request('/api/channels', 'POST', channel({ number: 1 }), 201);
});

test('keeping a ready channel respects the limit', async t => {
  const { db, account } = await harness(t), { request, settle } = await account('a@example.com');
  const saved = await request('/api/channels', 'POST', channel(), 201);
  await db.run("INSERT INTO channels(id,user_id,profile_id,kind,number,name,colour,config_json,updated_at) SELECT 'n'||n,user_id,profile_id,'own',100+n,'x','teal',config_json,updated_at FROM channels, generate_series(1,29) n WHERE id=?", saved.id);
  const ready = (await settle()).channels.filter(c => c.kind === 'ready' && !c.forYou);
  await request(`/api/channels/${ready[0].id}/keep`, 'POST', {}, 400);
});

test('keeping a ready channel brings another, and leaves the rest alone', async t => {
  const { account } = await harness(t), { request, settle } = await account('a@example.com');
  const before = (await settle()).channels, extras = before.filter(c => c.kind === 'ready' && !c.forYou);
  await request(`/api/channels/${extras[0].id}/keep`, 'POST', {});
  const after = (await settle()).channels, ready = after.filter(c => c.kind === 'ready' && !c.forYou);
  assert.equal(ready.length, 3);
  assert.equal(new Set(after.map(c => c.name)).size, after.length, 'the new one is a different kind');
  assert.equal(new Set(after.map(c => c.colour)).size, after.length);
  for (const old of extras.slice(1)) assert.deepEqual(shape(ready.find(c => c.id === old.id)), shape(old));
  await request(`/api/channels/${extras[0].id}`, 'DELETE', undefined, 204);
  assert.deepEqual((await settle()).channels.map(c => c.id).sort(), after.filter(c => c.id !== extras[0].id).map(c => c.id).sort());
});

const madeFor = guide => guide.channels.filter(item => item.kind === 'ready' && !item.forYou);
const queries = async (t, run) => {
  const statements = [], real = pg.Client.prototype.query;
  pg.Client.prototype.query = function (query, ...rest) { statements.push(query?.text ?? query); return real.call(this, query, ...rest); };
  t.after(() => { pg.Client.prototype.query = real; });
  await run(); pg.Client.prototype.query = real;
  return statements;
};

test('catalogs that cannot fill three are not looked through on every refresh, only when something changed', async t => {
  let size = 4; const few = ['Films', 'Short episodes'];
  const { db, account } = await harness(t, { size: () => size }), { request, settle } = await account('a@example.com');
  assert.deepEqual(madeFor(await settle()).map(item => item.name), few);
  const statements = await queries(t, () => request('/api/channels/refresh', 'POST', {}));
  assert.deepEqual(statements.filter(text => /UPDATE|INSERT|DELETE|catalog_snapshots|title_facts WHERE user_id=\$1$/.test(text)), []);
  assert.ok(statements.length < 12, `${statements.length} queries`);
  // Keeping or deleting one is looked at straight away: the kind that was deleted can be made again.
  const films = madeFor(await settle())[0];
  await request(`/api/channels/${films.id}/keep`, 'POST', {});
  assert.deepEqual(madeFor(await settle()).map(item => item.name), ['Short episodes']);
  await request(`/api/channels/${films.id}`, 'DELETE', undefined, 204);
  assert.deepEqual(madeFor(await settle()).map(item => item.name), few);
  // So is an addon that changed.
  size = 24;
  await db.run("UPDATE addons SET updated_at=to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')");
  assert.equal(madeFor(await settle()).length, 3);
});

test('there are three whatever is kept or deleted, and never two of a kind', async t => {
  const { account } = await harness(t), { request, settle } = await account('a@example.com');
  let guide = await settle();
  const mine = [];
  for (const step of ['keep', 'keep', 'delete', 'keep', 'keep', 'delete', 'delete', 'keep']) {
    if (step === 'keep') { const [first] = madeFor(guide); await request(`/api/channels/${first.id}/keep`, 'POST', {}); mine.push(first.id); }
    else await request(`/api/channels/${mine.shift()}`, 'DELETE', undefined, 204);
    guide = await settle();
    assert.equal(madeFor(guide).length, 3, `after ${step}: ${guide.channels.map(item => item.name)}`);
    assert.equal(new Set(guide.channels.map(item => item.name)).size, guide.channels.length);
    assert.equal(new Set(guide.channels.map(item => item.number)).size, guide.channels.length);
    assert.ok(mine.every(id => guide.channels.some(item => item.id === id && item.kind === 'own')));
  }
});

test('a refresh already running when a channel is kept does not hide the gap', async t => {
  let reached, release;
  const at = new Promise(resolve => { reached = resolve; }), gate = new Promise(resolve => { release = resolve; });
  let hold = false;
  const { db, account } = await harness(t, { before: async url => { if (hold && url.includes('/catalog/')) { reached(); await gate; } } }), { request, settle } = await account('a@example.com');
  const [first] = madeFor(await settle());
  // The weekly look is under way, waiting for a catalog, when the viewer keeps one of the channels.
  await db.run("UPDATE channels SET updated_at='2020-01-01T00:00:00.000Z' WHERE kind='ready'");
  await db.run("UPDATE catalog_snapshots SET fetched_at='2020-01-01T00:00:00.000Z',attempted_at='2020-01-01T00:00:00.000Z'");
  hold = true;
  const running = request('/api/channels/refresh', 'POST', {}); await at;
  await request(`/api/channels/${first.id}/keep`, 'POST', { timeZone: 'Europe/London' });
  const next = request('/api/channels/refresh', 'POST', {});
  setTimeout(release, 50);
  await running;
  const guide = await next;
  assert.equal(madeFor(guide).length, 3);
  assert.equal(guide.channels.find(item => item.id === first.id).kind, 'own');
  assert.equal((await request(`/api/channels/${first.id}`)).timeZone, 'Europe/London', 'what was kept is left alone');
});

test('two servers filling the same gap make one channel', async t => {
  const { db, account } = await harness(t), { request, elsewhere, settle } = await account('a@example.com');
  await Promise.all([request('/api/channels/refresh', 'POST', {}), elsewhere('/api/channels/refresh', 'POST', {})]);
  const [first] = madeFor(await settle());
  await request(`/api/channels/${first.id}/keep`, 'POST', {});
  // They do not agree on what suits the viewer: something is watched between the two.
  await db.run(`CREATE FUNCTION slow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.3); RETURN NEW; END $$`);
  await db.run("CREATE TRIGGER slow BEFORE INSERT ON channels FOR EACH ROW EXECUTE FUNCTION slow()");
  const one = request('/api/channels/refresh', 'POST', {});
  await new Promise(resolve => setTimeout(resolve, 100));
  for (const film of [0, 4]) await db.run(`INSERT INTO watch_states(id,user_id,profile_id,media_type,media_id,watched,position_seconds,updated_at) SELECT ?,user_id,profile_id,'movie',?,1,0,? FROM channels LIMIT 1`, `w${film}`, `movie-${film}`, new Date().toISOString());
  await Promise.all([one, elsewhere('/api/channels/refresh', 'POST', {})]);
  assert.equal(madeFor(await settle()).length, 3);
});

test('a ready channel that can no longer be filled goes', async t => {
  const { db, account } = await harness(t), { request, settle } = await account('a@example.com');
  await settle();
  const week = new Date(Date.now() - 8 * 86400000).toISOString();
  // What the old addon offered is gone: no catalog has this genre now.
  await db.run("UPDATE channels SET ready_key='genre:western-gone',updated_at=? WHERE name='Comedy'", week);
  await db.run("UPDATE channels SET updated_at=? WHERE kind='ready'", week);
  const again = await settle();
  assert.equal(again.channels.filter(c => c.kind === 'ready').length, 4, again.channels.map(c => c.name).join());
});

test('a long watchlist plays what was added last', async t => {
  const { account } = await harness(t), { request } = await account('a@example.com');
  const list = (await request('/api/lists')).items[0];
  for (let i = 0; i < 55; i++) await request(`/api/lists/${list.id}/items`, 'POST', { media_type: 'movie', media_id: `movie-${100 + i}`, title: `F${i}` }, 201);
  await request(`/api/lists/${list.id}/items`, 'POST', { media_type: 'series', media_id: 'series-5', title: 'Late' }, 201);
  const p = await request('/api/channels/preview', 'POST', { ...channel({ sources: [{ list: list.id, name: 'Saved' }] }), seed: 'x' });
  assert.ok(p.titles.some(x => x.key === 'series:series-5'), 'the newest title is in');
});

test('a short notice from a provider is not the length of a film', async t => {
  const { account } = await harness(t), { request } = await account('a@example.com');
  const saved = await request('/api/channels', 'POST', channel({ sources: [source('movie', 2)] }), 201), first = saved.items[0];
  const r = await request(`/api/channels/${saved.id}/playing`, 'PUT', { item: first.id, position: 0, duration: 62 });
  assert.equal(r.items[0].end - r.items[0].start, 6000);
});

test('a show without facts waits, rather than going out without a name', async t => {
  let down = true;
  const { account } = await harness(t, { fail: (kind, id) => kind === 'meta' && down && id === 'series-30' }), { request, settle } = await account('a@example.com');
  await request('/api/watch-state', 'PUT', { media_type: 'series', media_id: 'series-30', video_id: 'series-30:ep-3', watched: true });
  await settle(); down = false;
  await request('/api/episodes/series/series-30');
  await request('/api/watch-state', 'PUT', { media_type: 'series', media_id: 'series-30', video_id: 'series-30:ep-4', watched: true });
  const names = (await settle()).channels[0].items.map(i => i.media.name);
  assert.ok(!names.includes('Series'), names.join());
});

test('opening an unchanged guide is cheap, however many channels there are', async t => {
  const { account } = await harness(t), { request, settle } = await account('a@example.com');
  for (let n = 0; n < 6; n++) await request('/api/channels', 'POST', channel({ number: 20 + n, order: 'upTo' }), 201);
  await settle();
  const statements = await queries(t, () => request('/api/channels/refresh', 'POST', {}));
  assert.ok(statements.length < 12, `${statements.length} queries`);
  assert.deepEqual(statements.filter(text => /UPDATE|INSERT|DELETE/.test(text)), []);
});

test('a title being watched is not suggested under the id of another addon', async t => {
  const { account } = await harness(t), { request } = await account('a@example.com');
  await request('/api/watch-progress', 'PUT', { media_type: 'movie', media_id: 'other-3', position_seconds: 900, duration_seconds: 6000 });
  const { items } = await request('/api/picks/refresh', 'POST', {});
  assert.ok(items.length);
  assert.ok(!items.some(i => i.facts.id === 'movie-3'), 'same name and year');
});
