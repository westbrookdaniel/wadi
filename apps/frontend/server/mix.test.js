import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseTitles, fitsMix, keyOf, mixSchema, mixSourceSchema, readyMix, renewTitles } from './mix.js';
import { mixCatalogs, mixRuns, vouched } from './mix-catalogs.js';
import { titleFacts } from './title-facts.js';
import { mixName, mixPhrase, ruleName } from '../shared/mix.js';

const day = '2025-06-15', genre = value => ({ kind: 'genre', value }), country = value => ({ kind: 'country', value }), person = value => ({ kind: 'person', value });
const facts = (id, more = {}) => ({ type: 'series', id, name: `Name ${id}`, genres: ['comedy'], rating: 7.5, year: 2010, runtime: 25, ...more });
const mixOf = (more = {}) => mixSchema.parse(more);
const names = ['Amber', 'Birch', 'Cedar', 'Delta', 'Ember', 'Fjord', 'Grove', 'Heron', 'Inlet', 'Jetty', 'Kiln', 'Larch', 'Mill', 'North', 'Opal', 'Pine', 'Quay', 'Reed', 'Slate', 'Thorn'];
const pool = (count, more = () => ({})) => Array.from({ length: count }, (_, index) => ({ facts: facts(`s${index}`, { name: `${names[index % 20]} ${names[Math.floor(index / 20)]}`, ...more(index) }), position: index, size: count, rated: true }));
const ids = titles => titles.map(title => title.id);

test('two rules of a kind mean either, different kinds mean all, and what is left out is out', () => {
  const show = facts('a', { genres: ['comedy', 'horror'], country: 'France', cast: ['Ana Example'], year: 1994 });
  assert.ok(fitsMix({ include: [genre('comedy'), genre('western')] }, show));
  assert.ok(fitsMix({ include: [genre('western'), genre('comedy'), country('France'), person('ana example'), { kind: 'years', from: 1990, to: 1999 }] }, show));
  assert.ok(!fitsMix({ include: [genre('comedy'), country('Japan')] }, show));
  assert.ok(!fitsMix({ include: [genre('comedy')], exclude: [genre('horror')] }, show));
  assert.ok(!fitsMix({ include: [genre('comedy')], exclude: [{ kind: 'years', from: 1990, to: 1999 }] }, show));
  // One rule can want both at once.
  assert.ok(fitsMix({ include: [genre('comedy&horror')] }, show));
  assert.ok(!fitsMix({ include: [genre('comedy&romance')] }, show));
  // A title only says what to put first.
  assert.ok(fitsMix({ include: [{ kind: 'like', type: 'series', id: 'z', name: 'Z' }] }, show));
});
test('type, length, years and rating, and never adult titles', () => {
  const film = facts('f', { type: 'movie', runtime: 95 });
  assert.ok(fitsMix({ type: 'movie', length: 'feature', years: { from: 2000, to: 2010 }, rating: 7 }, film));
  assert.ok(!fitsMix({ type: 'series' }, film)); assert.ok(!fitsMix({ length: 'hour' }, film)); assert.ok(!fitsMix({ length: 'long' }, film));
  assert.ok(!fitsMix({ years: { from: 2011, to: 2020 } }, film)); assert.ok(!fitsMix({ rating: 8 }, film));
  // What is not known does not fit a rule about it.
  assert.ok(!fitsMix({ length: 'short' }, facts('x', { runtime: undefined }))); assert.ok(!fitsMix({ rating: 6 }, facts('x', { rating: undefined })));
  for (const word of ['adult', 'erotica', 'hentai']) assert.ok(!fitsMix({}, facts('x', { genres: ['drama', word] })));
});
test('anime is animation mainly from Japan, or whatever an addon calls anime', () => {
  const genresOf = meta => titleFacts({ id: 'x', type: 'series', name: 'X', ...meta }).genres;
  assert.ok(genresOf({ genres: ['Animation'], country: 'Japan' }).includes('anime'));
  assert.ok(genresOf({ genres: ['Animation'], country: 'Japan, United States', cast: ['Aoi Tanaka', 'Bo Sample'] }).includes('anime'));
  assert.ok(!genresOf({ genres: ['Animation'], country: 'Japan, United States', cast: ['Bo Sample'], director: ['Cleo Mockup'] }).includes('anime'));
  assert.ok(!genresOf({ genres: ['Animation'], country: 'United States, Japan', cast: ['Aoi Tanaka'] }).includes('anime'));
  assert.ok(!genresOf({ genres: ['Animation'] }).includes('anime'));
  assert.ok(!genresOf({ genres: ['Drama'], country: 'Japan' }).includes('anime'));
  assert.deepEqual(genresOf({ genres: ['Anime', 'Drama'] }), ['anime', 'drama']);
});
test('a name made to be slow to read is not', () => {
  const at = performance.now();
  titleFacts({ id: 'x', type: 'movie', name: 'X', genres: ['Animation'], country: 'Japan, United States', cast: [`${'ka'.repeat(36)} ka!`] });
  assert.ok(performance.now() - at < 200);
  for (const name of ['Shinichiro Ōta', 'Kyoko Hasshi', 'Ryu Mitchi', 'Jun Happyaku']) assert.ok(titleFacts({ id: 'x', type: 'movie', name: 'X', genres: ['Animation'], country: 'Japan, France', cast: [name] }).genres.includes('anime'), name);
});
test('facts have a country in one spelling, popularity, and names without markup', () => {
  const read = titleFacts({ id: 'x', type: 'movie', name: 'Salt &amp; Sand', country: 'USA, France', popularity: 12.34567 });
  assert.equal(read.name, 'Salt & Sand'); assert.equal(read.country, 'United States'); assert.equal(read.popularity, 12.346);
  assert.equal(titleFacts({ id: 'x', type: 'movie', name: 'X', country: 7, popularity: -1 }).country, undefined);
});
test('names say what a mix is', () => {
  assert.equal(mixPhrase({ include: [{ kind: 'years', from: 1990, to: 1999 }, genre('action')], type: 'movie' }), '1990s action films');
  assert.equal(mixPhrase({ include: [], type: 'series', length: 'short' }), 'short episodes');
  assert.equal(mixName({ include: [{ kind: 'anime' }] }), 'Anime mix');
  assert.equal(ruleName(country('South Korea')), 'From South Korea');
});

test('the best come first, one of a series, none that is out, unreleased or badly rated', () => {
  const candidates = [...pool(30), ...['Salt Road', 'Salt Road 2', 'Salt Road: Return'].map((name, index) => ({ facts: facts(`salt${index}`, { name }), rated: true })),
    { facts: facts('later', { name: 'Later', released: '2030-01-01' }), rated: true }, { facts: facts('poor', { name: 'Poor', rating: 3 }), rated: true }];
  const { titles, total } = chooseTitles({ mix: mixOf({ removed: ['series:s3'] }), candidates, exclude: new Set(['series:s4']), seed: 'v', day });
  assert.equal(titles.length, 24); assert.equal(new Set(ids(titles)).size, 24); assert.equal(total, 29);
  for (const id of ['s3', 's4', 'later', 'poor']) assert.ok(!ids(titles).includes(id), id);
  assert.ok(ids(titles).filter(id => id.startsWith('salt')).length <= 1);
  assert.deepEqual(chooseTitles({ mix: mixOf({ removed: ['series:s3'] }), candidates, exclude: new Set(['series:s4']), seed: 'v', day }).titles, titles);
  assert.ok(titles.every(title => !('genres' in title) && !('rating' in title)));
});
test('what is well known and what is mostly the genre come before the rest', () => {
  const candidates = pool(60, index => ({ popularity: 1000 - index * 10, genres: index % 2 ? ['comedy'] : ['drama', 'crime', 'thriller', 'comedy'] }));
  const { titles } = chooseTitles({ mix: mixOf({ include: [genre('comedy')] }), candidates, seed: 'v', day, limit: 12 });
  assert.ok(ids(titles).filter(id => Number(id.slice(1)) % 2).length >= 10, ids(titles).join());
});
test('a title to be like puts its kind first without leaving others out', () => {
  const candidates = pool(40, index => ({ genres: index < 30 ? ['comedy'] : ['mystery', 'crime'] })), like = [facts('mine', { genres: ['mystery', 'crime'] })];
  const { titles, total } = chooseTitles({ mix: mixOf(), candidates, like, seed: 'v', day });
  assert.equal(total, 40); assert.ok(ids(titles).slice(0, 8).every(id => Number(id.slice(1)) >= 30), ids(titles).join());
});
test('kept titles stay in front, and those that had their turn come back last', () => {
  const candidates = pool(26), first = chooseTitles({ mix: mixOf(), candidates, seed: 'v', day }).titles, keep = first.slice(0, 2);
  const next = chooseTitles({ mix: mixOf({ past: first.slice(2).map(keyOf) }), candidates, keep, seed: 'v', day }).titles;
  assert.deepEqual(next.slice(0, 2), keep); assert.equal(next.length, 24);
  assert.ok(next.slice(2, 4).every(title => !ids(first).includes(title.id)), 'new ones first');
  assert.deepEqual(ids(next.slice(4)), ids(first.slice(2, 22)), 'then the longest gone');
});
test('a new week brings a few, lets the oldest go, and keeps what is pinned and out what was removed', () => {
  const candidates = pool(60), { titles } = chooseTitles({ mix: mixOf(), candidates, seed: 'v', day }), mix = mixOf({ pinned: [titles[0]], removed: [keyOf(titles[5])] });
  const next = renewTitles({ mix, titles, candidates, seed: 'v', day: '2025-06-22' });
  assert.equal(next.titles.length, 24);
  const fresh = next.titles.filter(title => !ids(titles).includes(title.id));
  assert.equal(fresh.length, 6); assert.ok(ids(next.titles).includes(titles[0].id)); assert.ok(!ids(next.titles).includes(titles[5].id));
  assert.deepEqual(next.mix.past, titles.slice(1, 7).filter((_, index) => index !== 4).map(keyOf));
  // When there is nothing new, everything stays.
  assert.deepEqual(renewTitles({ mix: mixOf(), titles, candidates: pool(60).filter(item => ids(titles).includes(item.facts.id)), seed: 'v', day }).titles, titles);
  // One dismissed elsewhere goes, unless it was pinned here.
  const gone = renewTitles({ mix, titles, candidates, exclude: new Set([keyOf(titles[0]), keyOf(titles[7])]), seed: 'v', day }).titles;
  assert.ok(ids(gone).includes(titles[0].id)); assert.ok(!ids(gone).includes(titles[7].id));
});

test('limits', () => {
  const title = { type: 'movie', id: 'a', name: 'A' }, list = 'mix:1', ok = value => mixSourceSchema.safeParse(value).success;
  assert.ok(ok({ list, name: 'A mix', mix: {} })); assert.ok(!ok({ list: 'other', name: 'A mix', mix: {} }));
  assert.ok(!ok({ list, name: 'A mix', mix: {}, titles: Array(25).fill(title) }));
  for (const mix of [{ include: Array(13).fill(genre('x')) }, { exclude: Array(13).fill(genre('x')) }, { pinned: Array(25).fill(title) }, { removed: Array(301).fill('movie:a') }, { past: Array(97).fill('movie:a') },
    { include: [genre('x'.repeat(81))] }, { include: [{ kind: 'script', value: 'x' }] }, { rating: 11 }, { years: { from: 2000, to: 1990 } }, { include: [{ kind: 'years', from: 2000, to: 1990 }] }, { length: 'forever' }]) assert.ok(!mixSchema.safeParse(mix).success, JSON.stringify(mix).slice(0, 60));
  // A bad picture is left out, not a reason to refuse the channel.
  assert.equal(mixSourceSchema.parse({ list, name: 'A mix', mix: {}, titles: [{ ...title, poster: 'javascript:x' }] }).titles[0].poster, undefined);
  assert.ok(fitsMix(mixOf(readyMix('short')), facts('a'))); assert.ok(!fitsMix(mixOf(readyMix('films')), facts('a')));
});

const addon = (id, catalogs, more = {}) => ({ id, manifest: { name: id, catalogs, ...more } });
const top = (type, more = {}) => ({ type, id: 'top', name: 'Popular', extra: [{ name: 'genre', options: ['Animation', 'Comedy', 'Drama', '1994', '1999', '2004'] }, { name: 'skip' }, { name: 'search' }], ...more });
const asked = runs => runs.map(run => [run.catalog.addon.id, run.catalog.type, run.catalog.id, run.extras]);
test('pages are asked by genre, year, country and name, from the account’s own catalogs', () => {
  const films = addon('films', [top('movie'), top('series')]);
  assert.deepEqual(asked(mixRuns([films], mixOf({ include: [genre('comedy')] }))), [['films', 'movie', 'top', { genre: 'Comedy' }], ['films', 'series', 'top', { genre: 'Comedy' }]]);
  assert.deepEqual(asked(mixRuns([films], mixOf({ include: [genre('comedy')], type: 'movie', years: { from: 1990, to: 1999 } }))).map(item => item[3].genre).toSorted(), ['1994', '1999', 'Comedy']);
  assert.deepEqual(asked(mixRuns([films], mixOf({ include: [person('Ana Example')], type: 'movie' })))[0][3], { search: 'Ana Example' });
  assert.ok(asked(mixRuns([films], mixOf({ include: [{ kind: 'anime' }] }))).every(item => item[3].genre === 'Animation'));
  assert.ok(asked(mixRuns([films], mixOf(), [facts('l', { genres: ['drama', 'animation'] })])).every(item => item[3].genre === 'Animation'), 'the telling genre of a title');
});
test('an anime addon of its own kind is read, and vouches for what it lists', () => {
  const kitsu = addon('kitsu', [{ type: 'anime', id: 'kitsu-anime-popular', name: 'Popular', extra: [{ name: 'skip' }] }]);
  const [run] = mixRuns([kitsu], mixOf({ include: [{ kind: 'anime' }], type: 'series' }));
  assert.equal(run.catalog.type, 'anime'); assert.deepEqual(vouched(run.catalog).genres, ['anime']);
  assert.deepEqual(mixRuns([kitsu], mixOf()).length, 0, 'but not for a mix of anything');
});
test('a language in the name of a catalog is not a country', () => {
  const country = name => mixCatalogs([addon('a', [top('movie', { name })])])[0].country;
  assert.equal(country('Popular in English'), undefined); assert.equal(country('Best Korean drama'), 'South Korea'); assert.equal(country('Join us'), undefined);
});
test('adult addons and catalogs are never read', () => {
  const adult = [addon('late', [top('movie')], { behaviorHints: { adult: true } }), addon('XXX films', [top('movie')]), addon('mixed', [top('movie', { name: 'Adult' }), top('series', { id: 'erotic-top' })])];
  assert.deepEqual(mixCatalogs(adult), []);
  assert.deepEqual(mixCatalogs([addon('a', [top('movie', { extra: [{ name: 'genre', options: ['Comedy', 'Adult'] }] })])])[0].options, ['Comedy']);
  assert.deepEqual(mixCatalogs([addon('a', [top('movie', { extra: [{ name: 'calendar', isRequired: true }] }), { type: 'channel', id: 'x' }])]), []);
});
