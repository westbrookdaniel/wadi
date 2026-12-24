// Which ready-made channels suit a viewer. Pure, like the ranking it builds on.
import { rankTitles, signalWeight } from './ranking.js';

const NAMES = { documentary: 'Documentaries', 'sci-fi': 'Sci-fi', animation: 'Animation', family: 'Family' };
const GENERAL = ['films', 'genre:comedy', 'genre:drama', 'genre:crime', 'genre:action', 'genre:documentary'];
const COLOURS = ['green', 'blue', 'violet'];
const TITLES = 8, FEWEST = 4;
const isShort = facts => facts.type === 'series' && facts.runtime > 0 && facts.runtime <= 32;

const describe = key => key === 'films' ? { name: 'Films', fits: facts => facts.type === 'movie' }
  : key === 'short' ? { name: 'Short episodes', fits: isShort }
    : { name: NAMES[key.slice(6)] ?? key[6].toUpperCase() + key.slice(7), fits: facts => facts.genres?.includes(key.slice(6)) };

/** Up to three channels from the genres and lengths they watch most, or general ones for someone new. */
export function readyChannels({ candidates, history, exclude, seed, day, keep = [], count = 3 }) {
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
  for (const { facts } of candidates) for (const genre of facts.genres ?? []) common.set(genre, (common.get(genre) ?? 0) + 1);
  const others = [...common].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([genre]) => `genre:${genre}`);
  const used = new Set(), channels = [];
  for (const key of new Set([...keep, ...liked, ...GENERAL, 'short', ...others])) {
    if (channels.length === count) break;
    const { name, fits } = describe(key);
    // The channel is the taste. Within it, take what is well rated and varied.
    const titles = rankTitles({ candidates: candidates.filter(item => fits(item.facts) && !used.has(`${item.facts.type}:${item.facts.id}`)), exclude, seed: `${seed}:${key}`, day, limit: TITLES }).map(pick => pick.facts);
    if (titles.length < FEWEST) continue;
    for (const facts of titles) used.add(`${facts.type}:${facts.id}`);
    channels.push({ key, name, colour: COLOURS[channels.length % COLOURS.length], titles });
  }
  return channels;
}
