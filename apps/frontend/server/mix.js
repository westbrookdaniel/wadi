// A mix: rules in, titles out. Pure, like the ranking it builds on. Channels people make and
// the made for you ones are both filled here.
import { z } from 'zod';
import { MIX_TITLES } from '../shared/mix.js';
import { availableTitles, franchise, mergeTitles, rankTitles } from './ranking.js';

const text = max => z.string().trim().min(1).max(max);
const image = z.string().max(2048).refine(value => /^https?:\/\//.test(value)).optional().catch(undefined);
const type = z.enum(['movie', 'series']);
export const titleSchema = z.object({ type, id: text(512), name: text(300), poster: image, background: image, releaseInfo: z.string().max(40).optional(), runtime: z.number().positive().max(2000).optional() });

const year = z.number().int().min(1880).max(2100);
const years = z.object({ from: year, to: year }).refine(value => value.from <= value.to);
const ruleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('genre'), value: text(80) }),
  z.object({ kind: z.literal('anime') }),
  z.object({ kind: z.literal('country'), value: text(80) }),
  z.object({ kind: z.literal('person'), value: text(80) }),
  years.safeExtend({ kind: z.literal('years') }),
  z.object({ kind: z.literal('like'), type, id: text(512), name: text(300) }),
]);
const keys = max => z.array(text(520)).max(max).default([]);
export const mixSchema = z.object({
  include: z.array(ruleSchema).max(12).default([]),
  exclude: z.array(ruleSchema).max(12).default([]),
  type: z.enum(['both', 'movie', 'series']).default('both'),
  length: z.enum(['any', 'short', 'hour', 'feature', 'long']).default('any'),
  years: years.nullable().default(null),
  rating: z.number().min(0).max(9).default(0),
  seen: z.enum(['leaveOut', 'include']).default('leaveOut'),
  /** New titles join each week. */
  fresh: z.boolean().default(true),
  /** Always on, whatever the rules say. */
  pinned: z.array(titleSchema).max(MIX_TITLES).default([]),
  /** Never again. */
  removed: keys(300),
  /** Had their turn, oldest first. They come back once nothing else fits. */
  past: keys(96),
});
/**
 * A mix as one of a channel's sources. It has the shape of a watchlist too: apps from before mixes show it as one
 * and hand it back whole, and a server from before them finds an empty list instead of something it cannot read.
 * `titles` is what it plays, left out when that has yet to be worked out. `at` is when that was last done.
 */
export const mixSourceSchema = z.object({ list: text(80).refine(value => value.startsWith('mix:')), name: text(200), mix: mixSchema, titles: z.array(titleSchema).max(MIX_TITLES).optional(), at: z.iso.datetime().optional().catch(undefined) });

export const keyOf = ({ type, id }) => `${type}:${id}`;
export const toTitle = ({ type, id, name, poster, background, releaseInfo, runtime }) => ({ type, id, name, poster, background, releaseInfo, runtime });

const LENGTHS = { any: () => true, short: minutes => minutes <= 32, hour: minutes => minutes <= 65, feature: minutes => minutes <= 100, long: minutes => minutes > 120 };
/** Genres nothing is ever made from. */
export const ADULT = /^(?:adult|erotica?|hentai|porn\w*|xxx)$/;
const within = (facts, { from, to }) => facts.year >= from && facts.year <= to;
/** The same name can be spelt with an accented letter or with a letter and an accent. */
const sameName = (a, b) => a.normalize('NFKC').toLowerCase() === b.normalize('NFKC').toLowerCase();
const matches = {
  genre: (facts, rule) => rule.value.split('&').every(genre => facts.genres?.includes(genre)),
  anime: facts => Boolean(facts.genres?.includes('anime')),
  country: (facts, rule) => facts.country === rule.value,
  person: (facts, rule) => [...facts.directors ?? [], ...facts.cast ?? []].some(name => sameName(name, rule.value)),
  years: within,
  // Only says what to put first.
  like: () => true,
};
/** Two rules of a kind: either will do. Rules of different kinds: all of them. Anything left out is out. */
export function fitsMix({ include = [], exclude = [], type = 'both', length = 'any', years = null, rating = 0 }, facts) {
  return (type === 'both' || facts.type === type) && (length === 'any' || facts.runtime > 0 && LENGTHS[length](facts.runtime))
    && (!years || within(facts, years)) && (!rating || facts.rating >= rating) && !facts.genres?.some(genre => ADULT.test(genre))
    && [...Map.groupBy(include, rule => rule.kind).values()].every(rules => rules.some(rule => matches[rule.kind](facts, rule)))
    && !exclude.some(rule => rule.kind !== 'like' && matches[rule.kind](facts, rule));
}
/** The rules behind a made for you channel. */
export const readyMix = key => key === 'films' ? { include: [], type: 'movie' } : key === 'short' ? { include: [], type: 'series', length: 'short' }
  : { include: [key === 'genre:anime' ? { kind: 'anime' } : { kind: 'genre', value: key.slice(6) }] };

/** How well known each title is among the others, where the addon says so, and how much of it is what was asked for: a comedy before a crime drama with jokes. */
function weigh(mix, candidates) {
  const known = candidates.filter(item => item.facts.popularity).sort((a, b) => a.facts.popularity - b.facts.popularity || (keyOf(a.facts) < keyOf(b.facts) ? -1 : 1)), wanted = (mix.include ?? []).filter(rule => rule.kind === 'genre').map(rule => rule.value.split('&'));
  if (known.length >= candidates.length / 2) { for (const item of candidates) item.popularity = 0; known.forEach((item, index) => { item.popularity = (index + 1) / known.length; }); }
  if (wanted.length) for (const item of candidates) { const own = item.facts.genres.filter(genre => genre !== 'anime'); item.fit = Math.max(...wanted.map(genres => genres.every(genre => own.includes(genre)) ? genres.length / own.length : 0)); }
}
/**
 * Best first, after the ones to `keep`. Taste, quality and variety decide the order; `history` has the viewer's own signals
 * and `like` the titles it should be close to. `total` is how many fit altogether.
 */
export function chooseTitles({ mix, candidates, history = [], like = [], exclude = new Set(), keep = [], seed, day, limit = MIX_TITLES }) {
  const out = new Set([...exclude, ...mix.removed ?? []]), room = Math.max(0, limit - keep.length);
  const kept = new Set(keep.map(keyOf)), series = new Set(keep.map(title => franchise(title.name)));
  const fitting = mergeTitles(candidates).filter(item => fitsMix(mix, item.facts));
  const others = fitting.filter(({ facts }) => !kept.has(keyOf(facts)) && !series.has(franchise(facts.name)));
  weigh(mix, others);
  const available = new Map(availableTitles({ candidates: others, exclude: out, day }).map(facts => [keyOf(facts), facts]));
  const picked = rankTitles({ candidates: others, exclude: new Set([...out, ...mix.past ?? []]), seed, day, limit: room, chosen: true,
    history: [...history, ...like.map(facts => ({ facts, signal: 'like', at: `${day}T23:59:59Z` }))] }).map(pick => pick.facts);
  for (const { name } of picked) series.add(franchise(name));
  // Then those that had their turn longest ago.
  for (const key of mix.past ?? []) {
    const facts = available.get(key), name = facts && franchise(facts.name);
    if (picked.length < room && facts && !series.has(name)) { series.add(name); picked.push(facts); }
  }
  return { titles: [...keep, ...picked.map(toTitle)], total: keep.length + new Set([...available.values()].map(facts => franchise(facts.name))).size };
}

const NEW_EACH_WEEK = 6;
/** What a mix plays from this week on: a few new ones for those that have been there longest. Pinned ones stay. */
export function renewTitles({ mix, titles, ...rest }) {
  const pinned = new Set(mix.pinned.map(keyOf)), gone = new Set([...rest.exclude ?? [], ...mix.removed]);
  const stay = titles.filter(title => pinned.has(keyOf(title)) || !gone.has(keyOf(title)));
  const found = chooseTitles({ ...rest, mix, keep: stay, limit: stay.length + NEW_EACH_WEEK }).titles.slice(stay.length);
  const over = Math.max(0, stay.length + found.length - MIX_TITLES);
  const going = new Set(stay.filter(title => !pinned.has(keyOf(title))).slice(0, over).map(keyOf));
  const next = [...stay.filter(title => !going.has(keyOf(title))), ...found].slice(0, MIX_TITLES);
  return { titles: next, mix: { ...mix, past: [...mix.past.filter(key => !next.some(title => keyOf(title) === key)), ...going].slice(-96) } };
}
