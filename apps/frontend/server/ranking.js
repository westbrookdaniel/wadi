// Ranks titles for one viewer. Pure: same input, same answer. Nothing here knows
// where titles come from or which screen shows them.
//
// candidates: [{ facts, position, size, rated }]  position in its catalog, catalog length,
//             and whether that catalog normally supplies ratings
// history:    [{ facts, signal, episodes, at }]   signal: finished | watched | saved | quit | dismissed
//             | removed (from Continue Watching) | like (named in the rules of a mix)
// exclude:    keys of titles that must not appear (see titleKeys)
// chosen:     the candidates were already picked for what they are, so taste only orders them. Each may have a `fit`:
//             0..1, how much it is what was asked for
const DAY = 86400000;
const WEIGHT = { like: 6, finished: 1, watched: 1, saved: 0.5, quit: -0.35, dismissed: -0.25, removed: -0.15 };
const HALF_LIFE_DAYS = 60;
const FIT = 0.42;
// Shared by too many unlike titles to be why someone would enjoy one of them.
const BROAD = new Set(['action', 'adventure', 'comedy', 'drama']);
// A light title is no recommendation for a dark one, whatever else they share.
const TONES = ['animation', 'comedy', 'documentary', 'family', 'horror', 'romance'];

export function hash(value) {
  let h = 2166136261;
  for (let index = 0; index < value.length; index++) h = Math.imul(h ^ value.charCodeAt(index), 16777619);
  h = Math.imul(h ^ h >>> 13, 0x5bd1e995);
  return ((h ^ h >>> 15) >>> 0) / 2 ** 32;
}
const plain = name => name.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// The same title can arrive under different ids from different addons.
export function titleKeys(facts) {
  return [`${facts.type}:${facts.id}`, ...(facts.imdbId ? [`${facts.type}:${facts.imdbId}`] : []), ...(facts.year ? [`${facts.type}:${plain(facts.name)}:${facts.year}`] : [])];
}
export const franchise = name => plain(name.split(/[:–—]| - /)[0]).replace(/\b(?:part|chapter|vol|volume|season)\b.*$/, '').replace(/\s+(?:\d+|i{1,3}|iv|v|vi)$/, '').trim();
/** Who a title is known for: a small part in it is no reason to like another. */
const leads = facts => (facts.cast ?? []).slice(0, 5);
export const people = facts => [...facts.directors ?? [], ...leads(facts)];

/** Watching one episode says a little, a whole season says as much as a film, and no show says more than that. */
export function signalWeight({ signal, episodes = 0, at }, now) {
  const base = signal === 'watched' ? 1 - 0.5 ** (episodes / 2) : WEIGHT[signal] ?? 0;
  const age = Math.max(0, (now - Date.parse(at)) / DAY);
  return base * 0.5 ** ((Number.isFinite(age) ? age : 365) / HALF_LIFE_DAYS);
}

/** Whether a title has something in common with another that not every second title has. */
export function resembles(facts, other) {
  const telling = other.genres.filter(genre => !BROAD.has(genre));
  return (telling.length ? telling : other.genres).some(genre => facts.genres?.includes(genre));
}

/** One candidate per title, with the best position and everything any copy said. `keys` are all the ids it goes by. */
export function mergeTitles(candidates) {
  const pool = new Map();
  for (const { facts, position = 0, size = 1, rated = false, fit = 0, keys: ids = [], popularity = 1 - position / Math.max(size, 20) } of candidates) {
    const keys = [...ids, ...titleKeys(facts)], known = keys.map(key => pool.get(key)).find(Boolean);
    if (known) {
      known.popularity = Math.max(known.popularity, popularity); known.rated ||= rated;
      for (const [name, value] of Object.entries(facts)) if (known.facts[name] === undefined || Array.isArray(value) && !known.facts[name].length) known.facts[name] = value;
      for (const key of keys) { known.keys.add(key); pool.set(key, known); }
    } else { const entry = { facts: { ...facts }, popularity, rated, fit, keys: new Set(keys) }; for (const key of keys) pool.set(key, entry); }
  }
  return [...new Set(pool.values())];
}
/** Whether a title may be offered: not left out, already out in the world, and not badly rated. */
function availability(exclude, day) {
  const year = Number(day.slice(0, 4));
  return ({ facts, rated, keys }) => ![...keys, ...titleKeys(facts)].some(key => exclude.has(key))
    && !(facts.released > day) && !(facts.year > year)
    && !/^(?:upcoming|planned|in production|post production|rumou?red|announced|canceled before release)$/i.test(facts.status ?? '')
    // Missing a rating is only suspicious in a catalog that rates its other titles.
    && !(rated && facts.rating === undefined) && !(facts.rating < 5);
}
export const availableTitles = ({ candidates, exclude = new Set(), day }) => mergeTitles(candidates).filter(availability(exclude, day)).map(item => item.facts);

export function rankTitles({ candidates, history = [], exclude = new Set(), seed = '', day, limit = 18, chosen = false }) {
  const now = Date.parse(`${day}T23:59:59Z`), dayNumber = Math.floor(now / DAY);
  const all = mergeTitles(candidates), available = availability(exclude, day);
  const frequency = new Map();
  for (const { facts } of all) for (const genre of facts.genres ?? []) frequency.set(genre, (frequency.get(genre) ?? 0) + 1);
  const rarity = genre => Math.log(1 + (all.length + 1) / (frequency.get(genre) ?? 1));
  const length = genres => Math.hypot(...genres.map(rarity)) || 1;
  // 0..1 overlap where sharing Western counts for more than sharing Drama.
  const similar = (a, b) => {
    const A = a.genres ?? [], B = b.genres ?? [], shared = A.filter(genre => B.includes(genre));
    return shared.length ? shared.reduce((sum, genre) => sum + rarity(genre) ** 2, 0) / (length(A) * length(B)) : 0;
  };

  // Several signals for one title count once, as the strongest.
  const strongest = new Map();
  for (const item of history) {
    if (!item.facts) continue;
    const weight = signalWeight(item, now), key = titleKeys(item.facts)[0], previous = strongest.get(key);
    if (!previous || Math.abs(weight) > Math.abs(previous.weight)) strongest.set(key, { ...item, weight });
  }
  const signals = [...strongest.values()].filter(item => item.weight && (item.facts.genres?.length || people(item.facts).length));
  const liked = signals.filter(item => item.weight > 0);
  const evidence = liked.reduce((sum, item) => sum + item.weight, 0);
  const trust = evidence / (evidence + 1.5), known = evidence >= 0.4;
  const taste = new Map(), credits = new Map();
  for (const { facts, weight } of signals) {
    for (const genre of facts.genres ?? []) taste.set(genre, (taste.get(genre) ?? 0) + weight * rarity(genre) / length(facts.genres));
    for (const person of people(facts)) credits.set(person, (credits.get(person) ?? 0) + weight);
  }
  const tasteSize = Math.hypot(...taste.values()) || 1;
  const topWeight = Math.max(0.01, ...liked.map(item => item.weight));

  // A title named in the rules says more than what is popular.
  const near = chosen && history.some(item => item.signal === 'like');
  const score = ({ facts, popularity, fit }) => {
    const genres = facts.genres ?? [];
    const overall = genres.reduce((sum, genre) => sum + (taste.get(genre) ?? 0) * rarity(genre), 0) / tasteSize / length(genres);
    // Someone who likes both horror and comedy wants titles near either, not between them.
    const nearest = Math.max(0, ...liked.map(item => similar(item.facts, facts) * (0.5 + 0.5 * item.weight / topWeight)));
    const affinity = overall < 0 ? overall : 0.5 * overall + 0.5 * nearest;
    const cast = Math.max(-1, Math.min(1, people(facts).reduce((sum, person) => sum + (credits.get(person) ?? 0), 0)));
    // Above 7.5 a higher rating stops counting, or the same few famous titles win for everyone.
    const quality = facts.rating === undefined ? 0.35 : Math.max(0, Math.min(1, (facts.rating - 5.5) / 2));
    return { facts, affinity, cast, quality, popularity,
      score: trust * ((near ? 1 : 0.65) * affinity + 0.2 * cast) + (0.2 + 0.1 * (1 - trust)) * quality + (near ? 0.1 : chosen ? 0.27 : 0.02 + 0.25 * (1 - trust)) * popularity + 0.35 * fit
        // Which of many equally good titles comes up is this viewer's own, and mostly the same tomorrow.
        + (chosen ? 0.05 : 0.05 + 0.2 * trust) * hash(`${seed}:${facts.type}:${facts.id}`) + 0.05 * hash(`${seed}:${day}:${facts.type}:${facts.id}`) };
  };
  const scored = all.filter(available).map(score).sort((a, b) => b.score - a.score || (a.facts.id < b.facts.id ? -1 : 1));

  const described = scored.filter(item => item.facts.genres?.length || item.cast > 0);
  const fits = known && !chosen && described.length ? scored.filter(item => item.affinity >= FIT || item.cast > 0) : scored;
  // Good titles well outside their taste, in an order private to this viewer. Stepping
  // through it by day means tomorrow's is never the same as today's.
  const unusual = known && !chosen && liked.length >= 2 ? scored.filter(item => item.facts.genres?.length && item.affinity > -0.05 && item.affinity < 0.26 && item.cast <= 0 && item.quality >= 0.5)
    .sort((a, b) => b.quality + 0.3 * b.popularity - a.quality - 0.3 * a.popularity || (a.facts.id < b.facts.id ? -1 : 1)).slice(0, 14)
    .sort((a, b) => hash(`${seed}:${a.facts.id}`) - hash(`${seed}:${b.facts.id}`)) : [];
  const wildcard = unusual.length > 1 ? unusual[dayNumber % unusual.length] : null;

  const picked = [], used = new Set(), stems = new Set();
  const both = new Set(scored.map(item => item.facts.type)).size > 1;
  const take = (item, wild = false) => { picked.push({ ...item, wildcard: wild }); used.add(item); stems.add(franchise(item.facts.name)); };
  while (picked.length < limit) {
    if (wildcard && picked.length === 4 && !used.has(wildcard) && !stems.has(franchise(wildcard.facts.name))) { take(wildcard, true); continue; }
    const room = item => !used.has(item) && item !== wildcard && !stems.has(franchise(item.facts.name))
      // Any run from the start stays mixed, so a short row is as balanced as a long one.
      && (!both || picked.filter(other => other.facts.type === item.facts.type).length < Math.ceil((picked.length + 1) * 2 / 3));
    const choose = items => items.filter(room).slice(0, 60)
      .map(item => ({ item, value: item.score - (known ? 0.22 : 0.42) * Math.max(0, ...picked.map(other => similar(other.facts, item.facts))) }))
      .sort((a, b) => b.value - a.value)[0]?.item;
    const loosely = items => items.find(item => !used.has(item) && item !== wildcard && !stems.has(franchise(item.facts.name)));
    // Never pad a known taste with titles that point away from it.
    const next = choose(fits) ?? loosely(fits) ?? (picked.length < 6 ? choose(scored.filter(item => item.affinity >= 0)) : undefined);
    if (!next) break;
    take(next);
  }
  const mentions = new Map();
  return picked.map(({ facts, wildcard: wild, affinity, score: value }) => {
    const reason = wild ? { kind: 'wildcard', text: 'Something different' } : known ? explain(facts, liked, { similar, frequency, total: all.length, mentions }) : null;
    return { facts, reason, wildcard: wild, affinity, score: value };
  });
}

function explain(facts, liked, { similar, frequency, total, mentions }) {
  const seen = liked.filter(item => item.signal !== 'saved' || item.weight > 0.1);
  const verb = { finished: 'finished', watched: 'watched', saved: 'saved' };
  const mention = (key, reason) => { mentions.set(key, (mentions.get(key) ?? 0) + 1); return reason; };
  const director = (facts.directors ?? []).map(name => ({ name, from: seen.find(item => item.facts.directors?.includes(name)) })).find(item => item.from);
  if (director) return { kind: 'person', text: `Directed by ${director.name}, like ${director.from.facts.name}` };
  // Naming a title is a claim that the two are alike: same kind, same tone, and more in common than drama or action.
  const alike = other => other.type === facts.type && (franchise(other.name) === franchise(facts.name)
    || TONES.every(genre => Boolean(other.genres?.includes(genre)) === Boolean(facts.genres?.includes(genre)))
      && (facts.genres ?? []).some(genre => other.genres?.includes(genre) && !BROAD.has(genre) && (frequency.get(genre) ?? 0) <= Math.max(1, total * 0.3)));
  const close = seen.map(item => ({ item, link: similar(item.facts, facts) })).filter(({ item, link }) => link >= 0.6 && alike(item.facts))
    .sort((a, b) => b.link - a.link || b.item.weight - a.item.weight);
  // Among equally good links, name one we have not already named.
  const link = close.filter(item => item.link >= close[0].link * 0.85).sort((a, b) => (mentions.get(a.item.facts.id) ?? 0) - (mentions.get(b.item.facts.id) ?? 0) || b.link - a.link)[0];
  if (link && (mentions.get(link.item.facts.id) ?? 0) < 3) return mention(link.item.facts.id, { kind: link.item.signal, title: link.item.facts.name, text: `Because you ${verb[link.item.signal]} ${link.item.facts.name}` });
  const actor = leads(facts).map(name => ({ name, from: seen.find(item => leads(item.facts).includes(name)) })).find(item => item.from);
  if (actor) return { kind: 'person', text: `With ${actor.name}, from ${actor.from.facts.name}` };
  const watched = liked.filter(item => item.signal !== 'saved');
  const genre = (facts.genres ?? []).map(name => ({ name, count: watched.filter(item => item.facts.genres?.includes(name)).length }))
    .filter(item => item.count >= 4 && item.count >= watched.length * 0.4 && (frequency.get(item.name) ?? 0) <= total * 0.4).sort((a, b) => b.count - a.count)[0];
  return genre ? { kind: 'genre', text: `You watch a lot of ${genre.name}` } : null;
}
