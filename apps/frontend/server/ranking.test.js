import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankTitles, signalWeight, titleKeys } from './ranking.js';
import { runtimeMinutes } from '../shared/title-meta.js';
import { normalizeGenres, titleFacts } from './title-facts.js';

const day = '2026-03-10', now = Date.parse(`${day}T23:59:59Z`);
const ago = days => new Date(now - days * 86400000).toISOString();
// Letters, not numbers: "Name 2" would rightly be treated as a sequel.
const words = value => value.replace(/\d/g, digit => ['Ash', 'Birch', 'Cedar', 'Elm', 'Fir', 'Hazel', 'Larch', 'Maple', 'Oak', 'Pine'][digit]);
const title = (id, genres = [], more = {}) => ({ id, type: 'movie', name: words(id), year: 2020, rating: 7.5, genres, cast: [], directors: [], ...more });
const offer = (facts, rated = true) => facts.map((item, position) => ({ facts: item, position, size: facts.length, rated }));
const pool = ['comedy', 'western', 'horror', 'sci-fi', 'romance'].flatMap(genre => ['movie', 'series'].flatMap(type =>
  Array.from({ length: 8 }, (_, index) => title(`${genre}-${type}-${index}`, [genre, index % 2 ? 'drama' : 'adventure'], { type, rating: 6.5 + index % 4 * 0.7 }))));
const candidates = offer(pool);
const finished = (facts, days = 1) => ({ facts, signal: 'finished', at: ago(days) });
const western = [1, 2, 3].map(index => title(`seen-${index}`, ['western', 'drama'], { name: words(`Seen western ${index}`) }));
const rank = options => rankTitles({ candidates, seed: 'viewer', day, limit: 6, ...options });
const share = (picks, genre) => picks.filter(pick => pick.facts.genres.includes(genre)).length;

test('picks follow what was finished, and fade as it ages', () => {
  assert.ok(share(rank({ history: western.map(item => finished(item)) }), 'western') >= 4);
  assert.ok(share(rank({ history: western.map(item => finished(item, 720)) }), 'western') < 4);
  assert.ok(signalWeight({ signal: 'finished', at: ago(0) }, now) > signalWeight({ signal: 'saved', at: ago(0) }, now));
  assert.ok(signalWeight({ signal: 'finished', at: ago(120) }, now) < 0.3);
});
test('quitting early counts mildly against similar titles', () => {
  const comedy = finished(title('laugh', ['comedy']));
  const quit = [1, 2, 3].map(index => ({ facts: title(`q${index}`, ['horror']), signal: 'quit', at: ago(20) }));
  const score = history => rank({ history, limit: 40 }).filter(pick => pick.facts.genres.includes('horror')).length;
  assert.ok(score([comedy, ...quit]) <= score([comedy]));
  assert.ok(Math.abs(signalWeight(quit[0], now)) < signalWeight(comedy, now) / 2);
});
test('a long series says no more than one film, and does not swamp the rest', () => {
  const long = { facts: title('soap', ['romance'], { type: 'series' }), signal: 'watched', episodes: 400, at: ago(0) };
  assert.ok(signalWeight(long, now) <= 1);
  assert.ok(signalWeight({ ...long, episodes: 1 }, now) < 0.4);
  const picks = rank({ history: [long, ...western.map(item => finished(item))], limit: 6 });
  assert.ok(share(picks, 'western') > share(picks, 'romance'));
});
test('rare genres say more than common ones', () => {
  const common = offer([...Array.from({ length: 20 }, (_, index) => title(`d${index}`, ['drama'])), ...Array.from({ length: 3 }, (_, index) => title(`w${index}`, ['western'], { type: 'series' }))]);
  assert.equal(rank({ candidates: common, history: [finished(title('x', ['western', 'drama']))] }).slice(0, 3).filter(pick => pick.facts.genres.includes('western')).length > 0, true);
});
test('a shared director lifts a title and is the reason given', () => {
  const directed = title('directed', ['drama'], { directors: ['Ana Example'] });
  const pick = rank({ candidates: offer([...pool, directed]), history: [finished(title('first', ['drama'], { name: 'First Film', directors: ['Ana Example'] }))], limit: 18 }).find(item => item.facts.id === 'directed');
  assert.equal(pick.reason.text, 'Directed by Ana Example, like First Film');
});
test('seen, unreleased, badly rated and suspiciously unrated titles are left out', () => {
  const bad = [title('future', ['western'], { released: '2026-04-01' }), title('next-year', ['western'], { year: 2027 }), title('planned', ['western'], { status: 'In Production' }),
    title('unrated', ['western'], { rating: undefined }), title('awful', ['western'], { rating: 3 })];
  const seen = title('other-id', ['western'], { name: 'Same Film', year: 2001 });
  const ids = rank({ candidates: offer([...bad, title('mine', ['western'], { name: 'Same film!', year: 2001 }), ...pool]), history: western.map(item => finished(item)), exclude: new Set([...titleKeys(seen), 'movie:western-movie-3']), limit: 40 }).map(pick => pick.facts.id);
  for (const id of ['future', 'next-year', 'planned', 'unrated', 'awful', 'mine', 'western-movie-3']) assert.ok(!ids.includes(id), id);
});
test('films and series stay mixed from the first pick on, without repeats of one franchise', () => {
  const sequels = [1, 2, 3].map(index => title(`saga${index}`, ['western'], { name: `Dust Saga: Part ${index}`, rating: 9 }));
  const picks = rank({ candidates: offer([...sequels, ...pool]), history: western.map(item => finished(item)), limit: 12 });
  for (const length of [3, 6, 12]) { const films = picks.slice(0, length).filter(pick => pick.facts.type === 'movie').length; assert.ok(films >= 1 && films < length, `${films}/${length}`); }
  assert.ok(picks.filter(pick => pick.facts.name.startsWith('Dust Saga')).length <= 1);
});
test('one labelled wildcard, outside their taste, different tomorrow and between viewers', () => {
  const history = western.map(item => finished(item));
  const wild = (options = {}) => { const all = rank({ history, ...options }).filter(pick => pick.wildcard); assert.equal(all.length, 1); return all[0]; };
  assert.ok(!wild().facts.genres.includes('western'));
  assert.equal(wild().reason.text, 'Something different');
  for (let offset = 0; offset < 10; offset++) assert.notEqual(wild({ day: `2026-03-${10 + offset}` }).facts.id, wild({ day: `2026-03-${11 + offset}` }).facts.id);
  assert.ok(new Set(Array.from({ length: 12 }, (_, index) => wild({ seed: `viewer-${index}` }).facts.id)).size > 3);
});
test('a reason links titles of one kind and mood by something specific', () => {
  const reason = (seen, offered) => rank({ candidates: offer([title('Offered', offered.genres, offered), ...pool]), history: [finished(title('Seen', seen.genres, seen))], limit: 40 }).find(pick => pick.facts.id === 'Offered')?.reason?.title;
  const war = { genres: ['war', 'history', 'drama'] };
  assert.equal(reason(war, war), words('Seen'));
  assert.equal(reason({ ...war, type: 'series' }, war), undefined, 'a series is not why someone would like a film');
  assert.equal(reason({ genres: ['war', 'comedy'] }, { genres: ['war', 'drama'] }), undefined, 'nor a light title for a dark one');
  assert.equal(reason({ genres: ['drama', 'action'] }, { genres: ['drama', 'action'] }), undefined, 'nor genres that half of everything has');
});
test('a title taken out of Continue Watching counts a little less than one turned down', () => {
  const weight = signal => signalWeight({ signal, at: ago(0) }, now);
  assert.ok(weight('removed') < 0 && weight('removed') > weight('dismissed') && weight('dismissed') > weight('quit'));
});
test('reasons name something true, and weak links get none', () => {
  const history = western.map(item => finished(item));
  for (const pick of rank({ history, limit: 18 })) {
    if (pick.reason?.kind !== 'finished') continue;
    assert.ok(western.some(item => item.name === pick.reason.title) && pick.facts.genres.includes('western'));
  }
  assert.ok(rank({ history }).some(pick => /^Because you finished Seen western/.test(pick.reason?.text)));
  const weak = rank({ candidates: offer(pool.map(item => ({ ...item, genres: [...item.genres.slice(0, 1), 'drama'] }))), history: [finished(title('d', ['drama', 'war']))] });
  assert.ok(weak.every(pick => !pick.reason?.title));
  const saved = rank({ history: western.map(facts => ({ facts, signal: 'saved', at: ago(1) })) });
  assert.ok(saved.every(pick => !/finished|watched/.test(pick.reason?.text ?? '')));
  const series = { facts: title('s', ['western', 'drama'], { type: 'series', name: 'Long Show' }), signal: 'watched', episodes: 9, at: ago(1) };
  assert.ok(rank({ history: [series] }).every(pick => !/finished/.test(pick.reason?.text ?? '')));
});
test('a new profile gets varied, well-rated titles and no made-up reason', () => {
  const picks = rank({ history: [] });
  assert.equal(picks.length, 6);
  assert.ok(picks.every(pick => pick.reason === null && !pick.wildcard));
  assert.ok(new Set(picks.map(pick => pick.facts.genres[0])).size >= 4);
});
test('addons that send only names still give a stable, sensible list', () => {
  const sparse = offer(Array.from({ length: 10 }, (_, index) => ({ id: `n${index}`, type: 'movie', name: words(`Plain ${index}`) })), false);
  const picks = rank({ candidates: sparse, history: [finished({ id: 'z', type: 'movie', name: 'Z' }), finished(western[0])] });
  assert.equal(picks.length, 6);
  assert.ok(picks.every(pick => pick.reason === null));
  assert.deepEqual(rank({ candidates: [] }), []);
});
test('the same input gives the same answer, whatever order history arrives in', () => {
  const history = western.map((item, index) => finished(item, index));
  assert.deepEqual(rank({ history }), rank({ history: [...history].reverse() }));
  assert.notDeepEqual(rank({ history, limit: 18 }).map(pick => pick.facts.id), rank({ history, limit: 18, day: '2026-03-11' }).map(pick => pick.facts.id));
});
test('facts are read from the shapes addons really send', () => {
  assert.deepEqual([runtimeMinutes('120 min'), runtimeMinutes('1h 44min'), runtimeMinutes('2h'), runtimeMinutes('PT1H5M'), runtimeMinutes(45), runtimeMinutes('1:30:00'), runtimeMinutes('soon'), runtimeMinutes(0)], [120, 104, 120, 65, 45, 90, undefined, undefined]);
  assert.deepEqual(['1h44', '1.5 h', '1 hour, 44 minutes', '1'.repeat(1e6)].map(runtimeMinutes), [104, 90, 104, undefined]);
  assert.deepEqual(normalizeGenres(['Science Fiction', 'Sci-Fi & Fantasy', 'Action and Adventure']), ['sci-fi', 'fantasy', 'action', 'adventure']);
  const facts = titleFacts({ id: 'tt1', type: 'movie', name: 'A', imdbRating: '', director: 'Bo', links: [{ name: 'Comedy', category: 'Genres' }, { name: 'Cy', category: 'Cast' }], poster: 'javascript:alert(1)' });
  assert.deepEqual([facts.rating, facts.genres, facts.cast, facts.directors, facts.poster], [undefined, ['comedy'], ['Cy'], ['Bo'], undefined]);
  assert.equal(titleFacts({ id: 'x', type: 'channel', name: 'News' }), null);
});
