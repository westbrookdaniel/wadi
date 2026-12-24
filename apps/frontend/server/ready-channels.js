// Which ready-made channels suit a viewer. Pure, like the ranking it builds on.
import { rankTitles, signalWeight } from './ranking.js';

const NAMES = { documentary: 'Documentaries', biography: 'Biographies', short: 'Shorts', 'film-noir': 'Film noir', 'tv-movie': 'TV films', talk: 'Talk shows', 'talk-show': 'Talk shows', 'game-show': 'Game shows', 'reality-tv': 'Reality' };
// Out of date soon, or not much of a channel in any order. Only when nothing else is left.
const THIN = ['News', 'Talk shows', 'Game shows', 'Reality'];
// Not a kind anyone would choose from a guide, or not one to choose for them.
const NOT_KINDS = ['adult', 'erotic', 'erotica', 'hentai', 'porn', 'other', 'unknown', 'none', 'general'];
const isKind = key => { const genre = key.slice(6); return !key.startsWith('genre:') || genre.length <= 40 && /\p{L}/u.test(genre) && !/^[a-z]{1,2}$/.test(genre) && !NOT_KINDS.includes(genre); };
const GENERAL = ['films', 'genre:comedy', 'genre:drama', 'genre:crime', 'genre:action', 'genre:documentary'];
const COLOURS = ['green', 'blue', 'violet'];
const TITLES = 8, FEWEST = 4;
const isShort = facts => facts.type === 'series' && facts.runtime > 0 && facts.runtime <= 32;

const describe = key => key === 'films' ? { name: 'Films', fits: facts => facts.type === 'movie' }
  : key === 'short' ? { name: 'Short episodes', fits: isShort }
    : { name: NAMES[key.slice(6).replaceAll(' ', '-')] ?? key[6].toUpperCase() + key.slice(7), fits: facts => facts.genres?.includes(key.slice(6)) };

/**
 * Channels from the genres and lengths they watch most, or general ones for someone new. `keep` come first,
 * `skip` are not made again, and titles from `elsewhere` are used only when a channel cannot be filled without them.
 */
export function readyChannels({ candidates, history, exclude, seed, day, keep = [], skip = [], elsewhere = new Set(), count = 3 }) {
  const weights = new Map(), now = Date.parse(`${day}T23:59:59Z`);
  let total = 0;
  for (const item of history) {
    const weight = signalWeight(item, now);
    if (weight <= 0) continue;
    total += weight;
    const add = (key, share) => weights.set(key, (weights.get(key) ?? 0) + weight * share);
    // Drama is on nearly everything, so it says the least.
    for (const genre of item.facts.genres ?? []) add(`genre:${genre}`, genre === 'drama' ? 0.4 : 1);
    if (isShort(item.facts)) add('short', 1.1);
    if (item.facts.type === 'movie') add('films', 0.7);
  }
  const liked = total >= 1.5 ? [...weights].filter(([, weight]) => weight >= total * 0.2).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([key]) => key) : [];
  // Kept channels use up the usual kinds, so after those comes whatever else the catalogs have most of.
  const common = new Map();
  for (const { facts } of candidates) for (const genre of facts.genres ?? []) common.set(`genre:${genre}`, (common.get(`genre:${genre}`) ?? 0) + 1);
  const thin = key => Number(THIN.includes(describe(key).name));
  const others = [...common].filter(([, titles]) => titles >= FEWEST).sort(([a, most], [b, more]) => thin(a) - thin(b) || more - most || a.localeCompare(b)).map(([key]) => key);
  const idOf = ({ type, id }) => `${type}:${id}`;
  const used = new Set(), names = new Set(skip.map(key => describe(key).name)), channels = [];
  for (const key of new Set([...keep, ...[...liked, ...GENERAL, 'short', ...others].filter(isKind)])) {
    if (channels.length === count) break;
    const { name, fits } = describe(key);
    if (names.has(name)) continue;
    // The channel is the taste. Within it, take what is well rated and varied.
    const free = candidates.filter(item => fits(item.facts) && !used.has(idOf(item.facts)));
    const choose = from => rankTitles({ candidates: from, exclude, seed: `${seed}:${key}`, day, limit: TITLES }).map(pick => pick.facts);
    let titles = choose(free.filter(item => !elsewhere.has(idOf(item.facts))));
    if (titles.length < FEWEST && elsewhere.size) titles = choose(free);
    if (titles.length < FEWEST) continue;
    for (const facts of titles) used.add(idOf(facts));
    names.add(name);
    channels.push({ key, name, colour: COLOURS[channels.length % COLOURS.length], titles });
  }
  return channels;
}
