// Which catalog pages to ask for the titles a mix wants. Pure: addons and rules in, a short plan out.
import { countries, countryNamed } from '../shared/countries.js';
import { normalizeGenres } from './title-facts.js';

const TYPES = ['movie', 'series'], ADULT = /\b(?:adult|erotic\w*|hentai|porn\w*|xxx|nsfw)\b/i;
/** Asked when nothing says which genre: what most titles from anywhere are filed under. */
const BROAD = ['drama', 'comedy', 'thriller', 'romance', 'action', 'crime'];
// Too common to say what a title is like.
const VAGUE = ['drama', 'action', 'adventure', 'comedy'];
const PER_ADDON = 3, DEEPEST = 4;
// Short ones like "US" are too easily part of something else.
const named = countries.map(({ name, others }) => ({ name, called: new RegExp(`\\b(?:${[name, ...others].filter(word => word.length > 2).join('|')})\\b`, 'i') }));

/** Every film and series catalog that can be browsed, with what can be asked of it. */
export function mixCatalogs(addons) {
  return addons.filter(addon => addon.manifest.behaviorHints?.adult !== true && !ADULT.test(addon.manifest.name)).flatMap(addon => addon.manifest.catalogs.flatMap(catalog => {
    const extra = Array.isArray(catalog.extra) ? catalog.extra.filter(item => item?.name) : [], required = [...extra.filter(item => item.isRequired).map(item => item.name), ...catalog.extraRequired ?? []];
    const called = `${catalog.name ?? ''} ${catalog.id}`, options = extra.find(item => item.name === 'genre')?.options ?? catalog.genres;
    if (![...TYPES, 'anime'].includes(catalog.type) || ADULT.test(called) || required.some(name => name !== 'genre' && name !== 'search')) return [];
    return [{ addon, type: catalog.type, id: catalog.id, skips: extra.some(item => item.name === 'skip'), searches: extra.some(item => item.name === 'search'), required,
      options: Array.isArray(options) ? options.filter(option => typeof option === 'string' && !ADULT.test(option)).slice(0, 400) : [],
      anime: catalog.type === 'anime' || /\banime\b/i.test(called.replace(/[._-]/g, ' ')),
      country: named.find(({ called }) => called.test(catalog.name ?? ''))?.name }];
  }));
}
/** What a page holds because of how it was asked for, for addons whose titles do not say it themselves. */
export const vouched = (catalog, genre) => ({ genres: [...catalog.anime ? ['anime'] : [], ...genre && !/\d/.test(genre) && !countryNamed(genre) ? normalizeGenres([genre]) : []], country: catalog.country ?? (genre && countryNamed(genre)) });

/**
 * Runs of pages to read, the most telling first. Each is a catalog and what to ask it; page after page is read
 * until there are enough titles, some only `after` a few pages of the others. `like` has the facts of titles named in the rules.
 */
export function mixRuns(addons, { include, type, years }, like = []) {
  const catalogs = mixCatalogs(addons).filter(catalog => (type === 'both' || catalog.type === type || catalog.type === 'anime'));
  const of = kind => include.filter(rule => rule.kind === kind), genres = new Set(of('genre').flatMap(rule => rule.value.split('&')));
  const nations = of('country').map(rule => rule.value), spans = [...of('years'), ...years ? [years] : []];
  if (of('anime').length) for (const name of ['anime', 'animation']) genres.add(name);
  if (!genres.size) for (const facts of like) {
    const own = facts.genres ?? [], telling = own.filter(genre => !VAGUE.includes(genre));
    for (const genre of (telling.length ? telling : own).slice(0, 3)) genres.add(genre);
  }
  const runs = [];
  const add = (catalog, extras = {}, depth = DEEPEST, after = 0) => runs.push({ catalog, extras, depth: catalog.skips ? depth : 1, after });
  const each = (list, visit) => { const uses = new Map(); for (const catalog of list) { const key = `${catalog.addon.id}:${catalog.type}`, used = uses.get(key) ?? 0; if (used < PER_ADDON && visit(catalog)) uses.set(key, used + 1); } };
  const open = catalogs.filter(catalog => !catalog.required.length), byGenre = catalogs.filter(catalog => !catalog.required.includes('search'));
  // Catalogs that are what was asked for by name.
  if (of('anime').length) each(open.filter(catalog => catalog.anime), catalog => { add(catalog); return true; });
  for (const nation of nations) {
    each(open.filter(catalog => catalog.country === nation), catalog => { add(catalog); return true; });
    each(byGenre, catalog => { const option = catalog.options.find(value => countryNamed(value) === nation); if (option) add(catalog, { genre: option }); return option; });
  }
  for (const { value } of of('person')) each(catalogs.filter(catalog => catalog.searches && catalog.type !== 'anime'), catalog => { add(catalog, { search: value }, 1); return true; });
  const wanted = genres.size ? [...genres] : nations.length || of('person').length ? [null, ...BROAD] : [null];
  for (const genre of wanted) each(genre ? byGenre : open, catalog => {
    if (!genre) { if (!catalog.anime) add(catalog); return !catalog.anime; }
    const option = catalog.options.find(value => normalizeGenres([value]).includes(genre));
    if (option) add(catalog, { genre: option });
    return option;
  });
  // Decades are read a year at a time, spread out so that a few years stand for all of them. What is popular comes first: a year holds everything made in it.
  for (const { from, to } of spans) for (const step of [0, 5, 2, 7, 4, 9, 1, 6, 3, 8]) each(byGenre, catalog => {
    const wanted = catalog.options.filter(option => /^\d{4}$/.test(option) && option >= from && option <= to && (option - from) % 10 === step);
    for (const genre of wanted.slice(0, 2)) add(catalog, { genre }, 1, genres.size ? 2 : 1);
    return wanted.length;
  });
  return runs;
}
