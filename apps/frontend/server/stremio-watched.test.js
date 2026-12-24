import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { readWatched, watchedEpisodes } from './stremio-watched.js';

const list = (count, from = 1) => Array.from({ length: count }, (_, index) => ({ id: `tt1:1:${from + index}`, season: 1, episode: from + index }));
const pack = (anchor, length, seen) => { const bits = Buffer.alloc(Math.ceil(length / 8)); for (const index of seen) bits[index >> 3] |= 1 << (index & 7); return `${anchor}:${length}:${deflateSync(bits).toString('base64')}`; };
const seen = (value, episodes) => watchedEpisodes(readWatched(value), episodes);

test('reads what stremio-core writes', () => {
  // Both are from stremio-core's own tests.
  const nine = list(9).map(episode => ({ ...episode, id: episode.id.replace('tt1', 'tt2934286') }));
  const ids = seen('tt2934286:1:5:5:eJyTZwAAAEAAIA==', nine);
  assert.equal(ids.at(-1), 'tt2934286:1:5');
  assert.ok(!ids.includes('tt2934286:1:6'));
  const shows = Array.from({ length: 30 }, (_, index) => ({ id: `tt7767422:${1 + Math.floor(index / 8)}:${1 + index % 8}`, season: 1 + Math.floor(index / 8), episode: 1 + index % 8 }));
  assert.deepEqual(seen('tt7767422:3:8:24:eJz7//8/AAX9Av4=', shows), shows.slice(0, 24).map(episode => episode.id));
  assert.equal(readWatched('undefined:1:eJwDAAAAAAE='), null, 'nothing seen');
  assert.equal(readWatched(pack('undefined', 3, [2])), null, 'seen, but not in its list');
});

test('follows Stremio’s order, whatever order the addon uses', () => {
  const episodes = [{ id: 'c', season: 2, episode: 1 }, { id: 'x', season: null, episode: null, released: '2020-01-01' }, { id: 'b', season: 1, episode: 2 }, { id: 'special', season: 0, episode: 1 }, { id: 'a', season: 1, episode: 1 },
    { id: 'b-later', season: 1, episode: 2, released: '2021-01-01' }];
  // x, special, a, b, b-later, c
  assert.deepEqual(seen(pack('c', 6, [0, 1, 4, 5]), episodes), ['x', 'special', 'b-later', 'c']);
});

test('counts from the last seen episode when the list has changed', () => {
  const value = pack('tt1:1:4', 4, [0, 2, 3]);
  assert.deepEqual(seen(value, list(4)), ['tt1:1:1', 'tt1:1:3', 'tt1:1:4']);
  assert.deepEqual(seen(value, list(20)), ['tt1:1:1', 'tt1:1:3', 'tt1:1:4'], 'more after it');
  const special = { id: 'special', season: 0, episode: 1 };
  assert.deepEqual(seen(value, [special, ...list(9)]), ['tt1:1:1', 'tt1:1:3', 'tt1:1:4'], 'one more before it');
  assert.deepEqual(seen(value, list(6, 3)), ['tt1:1:3', 'tt1:1:4'], 'the first two are gone');
  assert.equal(seen(value, list(3)), null, 'the last seen one is gone');
  assert.equal(seen(value, []), null);
});

test('agrees with stremio-core on any list that grew', () => {
  // `watched_bitfield` in library_item.rs and `construct_with_videos` in watched_bitfield.rs, step by step.
  const min = -(2 ** 63), sorted = videos => videos.filter((video, index) => videos.findIndex(({ id }) => id === video.id) === index)
    .toSorted((a, b) => { const key = ({ season, episode, released }) => [...season === null || episode === null ? [min, min] : [season, episode], released ? Date.parse(released) : min], x = key(a), y = key(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; }).map(({ id }) => id);
  const core = (anchor, length, set, ids) => { const offset = length - ids.indexOf(anchor) - 1; return ids.filter((_, index) => set.has(index + offset)); };
  let state = 62; const random = max => { state = Math.imul(state, 1103515245) + 12345 >>> 0; return (state >>> 8) % max; };
  const video = index => ({ id: `v${index}`, season: random(9) ? random(4) : null, episode: random(12), released: random(3) ? new Date(Date.UTC(2020, 0, 1 + random(400))).toISOString() : undefined });
  for (let round = 0; round < 500; round++) {
    const before = Array.from({ length: 1 + random(40) }, (_, index) => video(index)), after = [...before];
    for (let more = random(6); more > 0; more--) after.splice(random(after.length + 1), 0, random(4) ? video(100 + more) : { ...before[0] });
    const ids = sorted(before), set = new Set(ids.keys().filter(() => random(2)));
    if (!set.size) continue;
    const last = Math.max(...set);
    assert.deepEqual(seen(pack(ids[last], last + 1, set), after), core(ids[last], last + 1, set, sorted(after)));
  }
});

test('leaves out what it cannot read', () => {
  const bits = deflateSync(Buffer.from([1])).toString('base64');
  for (const value of ['', 'x', 'a:b', `tt1:1:1:x:${bits}`, `tt1:1:1:-1:${bits}`, `tt1:1:1:0:${bits}`, `tt1:1:1:1e99:${bits}`, `:1:${bits}`, 'tt1:1:1:1:', 'tt1:1:1:1:!!!!', 'tt1:1:1:1:aGVsbG8=', `tt1:1:1:1:${bits.slice(0, 6)}`, `tt1:1:1:1:${Buffer.alloc(9).toString('base64')}`]) assert.equal(readWatched(value), null, value);
});

test('does not unpack a zip bomb', () => {
  const bomb = deflateSync(Buffer.alloc(50_000_000, 255)).toString('base64'), before = process.memoryUsage().arrayBuffers;
  assert.equal(readWatched(`tt1:1:1:1:${bomb}`), null);
  assert.ok(process.memoryUsage().arrayBuffers - before < 5_000_000);
});
