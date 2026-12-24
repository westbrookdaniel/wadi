import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createApp } from './main.js';
import { library, poolCatalogs } from './library.js';
import { viewerDay } from './picks.js';
import { testDatabase, testInvite } from './test-database.js';

async function listen(server) { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return `http://127.0.0.1:${server.address().port}`; }
async function harness(t, provider) {
  let code;
  const { app, db } = createApp({ database: await testDatabase(t), allowPrivateAddons: true, sendVerificationEmail: async value => { code = value.code; } });
  const server = createServer(app), base = await listen(server), upstream = createServer(provider), origin = await listen(upstream);
  t.after(async () => { for (const item of [server, upstream]) { item.closeAllConnections(); item.close(); } await db.close(); });
  const invite = await testInvite(db);
  const account = async email => {
    let token, profile;
    const request = async (path, method = 'GET', body, status = 200) => {
      const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(profile ? { 'X-Wadi-Profile': profile } : {}) }, body: body && JSON.stringify(body) });
      const text = await response.text(); assert.equal(response.status, status, `${method} ${path}: ${text}`);
      return text && response.status !== 204 ? JSON.parse(text) : null;
    };
    const pending = await request('/api/auth/register', 'POST', { email, password: 'local-picks-test', invite }, 202);
    const auth = await request('/api/auth/verify-email', 'POST', { challenge: pending.challenge, code }); token = auth.token;
    return { request, main: auth.active_profile_id, as: id => { profile = id; } };
  };
  return { db, origin, account };
}
const genres = ['Western', 'Comedy', 'Horror', 'Romance'];
const meta = (type, index) => ({ id: `${type}-${index}`, type, name: `${genres[index % 4]} ${String.fromCharCode(65 + index)} ${type}`, genres: [genres[index % 4], 'Drama'], imdbRating: String(7 + index % 3), releaseInfo: '2015', runtime: '30 min', background: 'https://img.example/x.jpg' });
const catalogs = [{ type: 'movie', id: 'top' }, { type: 'series', id: 'top' }];

test('picks are quick to read, refreshed within bounds, stable for the day, and private to a profile', async t => {
  let calls = [], broken = false;
  const { db, origin, account } = await harness(t, (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url.endsWith('/manifest.json')) return res.end(JSON.stringify({ id: 'p', name: 'P', version: '1', resources: ['catalog', 'meta'], types: ['movie', 'series'], catalogs }));
    calls.push(req.url);
    if (broken) { res.writeHead(500); return res.end('{}'); }
    const [, kind, type, id] = /\/(catalog|meta)\/(\w+)\/(.+)\.json/.exec(req.url);
    res.end(JSON.stringify(kind === 'catalog' ? { metas: Array.from({ length: 24 }, (_, index) => meta(type, index)) } : { meta: { ...meta(type, 0), id: decodeURIComponent(id), name: 'Old Western' } }));
  });
  const { request, main, as } = await account('picks@example.com');
  await request('/api/addons/install', 'POST', { url: origin + '/manifest.json' }, 201);
  const empty = await request('/api/picks');
  assert.deepEqual([empty.items, empty.stale, calls.length], [[], true, 0], 'reading never calls an addon');
  const fresh = await request('/api/picks/refresh', 'POST', {});
  assert.equal(calls.length, 2, 'one call per catalog');
  assert.ok(fresh.items.length >= 6 && fresh.items.every(item => item.reason === null));

  const watch = (id, type = 'movie') => request('/api/watch-state', 'PUT', { media_type: type, media_id: id, watched: true });
  for (let index = 0; index < 8; index++) await watch(`old-${index}`);
  assert.equal((await request('/api/picks')).stale, true);
  calls = [];
  const picks = await request('/api/picks/refresh', 'POST', {});
  assert.equal(calls.length, 6, 'history is looked up a few titles at a time, and catalogs are not fetched again');
  assert.ok(picks.items.filter(item => item.facts.genres.includes('western')).length >= 3);
  assert.ok(picks.items.some(item => item.reason?.text === 'Because you finished Old Western'));
  assert.deepEqual(await request('/api/picks'), { ...picks, stale: false });
  await request('/api/watch-progress', 'PUT', { media_type: 'movie', media_id: 'old-0', position_seconds: 5, duration_seconds: 100 });
  assert.equal((await request('/api/picks')).stale, false, 'progress inside a known title changes nothing');
  await db.run("UPDATE profile_picks SET refreshed_at='2000-01-01T00:00:00Z'");
  assert.deepEqual((await request('/api/picks/refresh', 'POST', {})).items, picks.items, 'finishing the backfill keeps the picks for the day');

  // Tomorrow's picks use everything learned.
  await db.run("UPDATE profile_picks SET day='2000-01-01'");
  const settled = await request('/api/picks/refresh', 'POST', {});

  // Not for me, and undo.
  const [first] = settled.items, path = `/api/picks/dismissals/${first.facts.type}/${first.facts.id}`;
  await request(path, 'PUT', undefined, 204); await request(path, 'PUT', undefined, 204);
  assert.ok(!(await request('/api/picks')).items.some(item => item.facts.id === first.facts.id));
  assert.ok(!(await request('/api/picks/refresh', 'POST', {})).items.some(item => item.facts.id === first.facts.id));
  await request(path, 'DELETE', undefined, 204);
  assert.deepEqual((await request('/api/picks/refresh', 'POST', {})).items, settled.items, 'undo brings the same picks back');
  await request('/api/picks/dismissals/channel/x', 'PUT', undefined, 400);

  // A started title leaves the saved picks before any refresh.
  const second = settled.items[1].facts;
  await request('/api/watch-progress', 'PUT', { media_type: second.type, media_id: second.id, position_seconds: 50, duration_seconds: 1000 });
  assert.ok(!(await request('/api/picks')).items.some(item => item.facts.id === second.id));

  // Another profile, and another account, learn nothing from this one.
  await request(path, 'PUT', undefined, 204);
  const other = await request('/api/profiles', 'POST', { name: 'Second' }, 201); as(other.id);
  assert.deepEqual((await request('/api/picks')).items, []);
  const theirs = await request('/api/picks/refresh', 'POST', {});
  assert.ok(theirs.items.length && theirs.items.every(item => item.reason === null));
  assert.equal((await db.get('SELECT count(*)::int AS n FROM pick_dismissals WHERE profile_id=?', other.id)).n, 0);
  const stranger = await account('stranger@example.com');
  assert.deepEqual((await stranger.request('/api/picks/refresh', 'POST', {})).items, []);
  stranger.as(main); await stranger.request('/api/picks', 'GET', undefined, 404);

  // A broken addon leaves the last good catalogs in place.
  broken = true; as(main); await db.run("UPDATE catalog_snapshots SET fetched_at='2000-01-01T00:00:00Z',attempted_at='2000-01-01T00:00:00Z'"); await db.run("UPDATE profile_picks SET day='2000-01-01'");
  assert.ok((await request('/api/picks/refresh', 'POST', {})).items.length >= 6);

  // All three features off: nothing is ranked or fetched.
  const layout = { pages: { home: { order: [], hidden: [] } }, hero: { hidden: false, source: 'first', rotate: true }, madeForYou: { search: false, channels: false } };
  assert.deepEqual((await request('/api/settings/browse-layout', 'PUT', layout)).madeForYou, layout.madeForYou);
  // An app from before the switches saves the layout without them.
  const { madeForYou: _, ...older } = layout;
  await request('/api/settings/browse-layout', 'PUT', older);
  assert.deepEqual((await request('/api/settings/browse-layout')).madeForYou, layout.madeForYou);
  calls = []; await db.run("UPDATE profile_picks SET day='2000-01-01'");
  assert.deepEqual(await request('/api/picks/refresh', 'POST', {}), { day: viewerDay(), stale: false, items: [] });
  assert.equal(calls.length, 0);
  // Made for you may be any of several sources at the top. The release before this one drops `sources`, and is read by what is left.
  const sources = [{ key: 'first', on: true }, { key: 'auto', on: true }], hero = { ...layout.hero, sources, keepRows: false };
  assert.deepEqual((await request('/api/settings/browse-layout', 'PUT', { ...layout, hero })).hero, hero);
  assert.ok((await request('/api/picks/refresh', 'POST', {})).items.length);
  await db.run("UPDATE profile_picks SET day='2000-01-01'"); calls = [];
  await request('/api/settings/browse-layout', 'PUT', { ...layout, hero: { ...hero, hidden: true } });
  assert.deepEqual((await request('/api/picks/refresh', 'POST', {})).items, []);
  as(other.id); assert.ok((await request('/api/picks')).items.length, 'the switches belong to one profile');
  as(undefined); await request(`/api/profiles/${other.id}`, 'DELETE', undefined, 204);
  assert.equal((await db.get('SELECT count(*)::int AS n FROM profile_picks WHERE profile_id=?', other.id)).n, 0);
});

test('a title removed from Continue Watching counts mildly against its kind, and never returns as a pick', async t => {
  const { db, account } = await harness(t, (_, res) => res.end('{}'));
  const { request, main } = await account('removed@example.com');
  const user = await db.get('SELECT user_id AS id FROM profiles WHERE id=?', main);
  const titles = library({ db, userAddons: async () => [], fetchMetadata: async () => null, fetchCatalog: async () => null });
  const offered = ['half', 'late', 'show', 'left'].map(id => ({ facts: { id, type: id === 'show' ? 'series' : 'movie', name: id, genres: ['drama'], cast: [], directors: [] } }));
  const learn = async () => { const { signals, seen } = await titles.history({ ...user, profile_id: main }, { day: viewerDay(), offered, deadline: Date.now() + 1000 }); return [Object.fromEntries(signals.map(item => [item.facts.id, item.signal])), [...seen.keys()].sort()]; };
  const progress = (media_id, position_seconds, more) => request('/api/watch-progress', 'PUT', { media_type: 'movie', media_id, position_seconds, duration_seconds: 100, ...more });
  const remove = (media_id, dismissed = true, more) => request('/api/continue-watching/dismissed', 'PUT', { media_type: 'movie', media_id, dismissed, ...more }, 204);
  await progress('half', 40); await progress('late', 80); await progress('left', 40);
  await request('/api/watch-state', 'PUT', { media_type: 'series', media_id: 'show', video_id: 'e1', watched: true });
  await progress('show', 10, { media_type: 'series', video_id: 'e2' });
  const all = ['movie:half', 'movie:late', 'movie:left', 'series:show'];
  assert.deepEqual(await learn(), [{ show: 'watched' }, all]);
  await remove('half'); await remove('late'); await remove('show', true, { media_type: 'series', video_id: 'e2' });
  assert.deepEqual(await learn(), [{ half: 'removed', show: 'watched' }, all], 'finished episodes still count for a show');
  await remove('half', false);
  assert.deepEqual(await learn(), [{ show: 'watched' }, all], 'undo takes it back');
});
test('catalogs are balanced, capped, and skip ones that cannot be browsed', () => {
  const addon = (id, list, more) => ({ id, manifest: { catalogs: list, ...more } });
  const many = Array.from({ length: 6 }, (_, index) => addon(`a${index}`, [{ type: 'movie', id: '1' }, { type: 'movie', id: '2' }, { type: 'movie', id: '3' }, { type: 'series', id: '1' }]));
  const picked = poolCatalogs(many);
  assert.deepEqual([picked.length, picked.filter(item => item.type === 'series').length], [6, 3]);
  assert.deepEqual(poolCatalogs([addon('s', [{ type: 'movie', id: 'q', extra: [{ name: 'search', isRequired: true }] }, { type: 'tv', id: 'x' }]), addon('adult', [{ type: 'movie', id: 'z' }], { behaviorHints: { adult: true } })]), []);
});
test('a viewer day is accepted only near the server day', () => {
  const now = Date.parse('2026-03-10T23:30:00Z');
  assert.deepEqual(['2026-03-11', '2026-03-10', '2026-05-01', 'x', undefined].map(value => viewerDay(value, now)), ['2026-03-11', '2026-03-10', '2026-03-10', '2026-03-10', '2026-03-10']);
});
