// The few facts about a title that ranking and channels need, read from whatever
// shape an addon sends. Everything is optional except an id, a type and a name.
import { countryNamed } from '../shared/countries.js';
import { people } from './ranking.js';
import { castOf, genresOf, linked, list, ratingOf, runtimeMinutes, text } from '../shared/title-meta.js';

/** As many as a title's page shows. Taste only goes by the first few (see `ranking.js`). */
const CAST = 8;
const image = value => typeof value === 'string' && /^https?:\/\//i.test(value) && value.length <= 2048 ? value : undefined;

const genreAliases = { 'science fiction': 'sci-fi', scifi: 'sci-fi', 'sci fi': 'sci-fi', romantic: 'romance', animated: 'animation', kids: 'family', children: 'family', suspense: 'thriller', docuseries: 'documentary', historical: 'history', musical: 'music' };
export function normalizeGenres(values) {
  const names = list(values).flatMap(value => value.split(/\s*(?:&|\/|\band\b)\s*/i)).map(value => value.trim().toLowerCase()).filter(Boolean);
  return [...new Set(names.map(name => genreAliases[name] ?? name))].slice(0, 8);
}
// Every sound of a Japanese name written in our letters, so "Aoi Tanaka" passes and "Cleo Mockup" does not. Each sound can
// be read in one way only: with two, a long name that fails takes twice as long for every sound in it.
const japaneseName = name => /^\S+(?:\s\S+)+$/.test(name) && /^(?:(?:k?ky?|s?sh?|t?ts?|t?ch|p?py?|[gnhbmr]y?|[zdwyjf])?[aiueo]|n(?![aiueoy])|\s)+$/i.test(name.normalize('NFD').replace(/\p{M}/gu, ''));
// Some American films list Japan first too. When both are named, someone in it has to be Japanese.
const isAnime = (genres, countries, people) => genres.includes('animation') && countries[0] === 'Japan'
  && (!countries.some(country => ['United States', 'United Kingdom', 'France', 'Canada'].includes(country)) || !people.length || people.some(japaneseName));

export function titleFacts(meta, fallbackType) {
  if (!meta || typeof meta !== 'object') return null;
  const id = text(String(meta.id ?? ''), 512), type = text(meta.type, 40) ?? fallbackType, name = text(meta.name) ?? text(meta.title);
  if (!id || !name || !['movie', 'series'].includes(type)) return null;
  const released = typeof meta.released === 'string' && Number.isFinite(Date.parse(meta.released)) ? new Date(meta.released).toISOString().slice(0, 10) : undefined;
  const releaseInfo = text(String(meta.releaseInfo ?? meta.year ?? ''), 40);
  const year = Number(/\d{4}/.exec(releaseInfo ?? released ?? '')?.[0]) || undefined;
  const countries = list(meta.country).map(country => countryNamed(country) ?? country);
  const genres = normalizeGenres(genresOf(meta)), cast = castOf(meta).slice(0, CAST), directors = (list(meta.director).length ? list(meta.director) : linked(meta, 'directors')).slice(0, 3);
  return JSON.parse(JSON.stringify({
    id, type, name, releaseInfo, released, year, rating: ratingOf(meta),
    // How much it is watched just now, on whatever scale the addon has.
    popularity: meta.popularity > 0 ? Math.round(meta.popularity * 1000) / 1000 : undefined,
    imdbId: /^tt\d+$/.test(meta.imdb_id ?? '') ? meta.imdb_id : undefined,
    // Where it is mainly from.
    country: countries[0],
    genres: !genres.includes('anime') && isAnime(genres, countries, people({ directors, cast })) ? [...genres, 'anime'] : genres, cast, directors,
    runtime: runtimeMinutes(meta.runtime), status: text(meta.status, 40),
    poster: image(meta.poster), background: image(meta.background), description: text(meta.description, 400),
  }));
}
