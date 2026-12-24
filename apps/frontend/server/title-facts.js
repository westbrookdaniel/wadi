// The few facts about a title that ranking and channels need, read from whatever
// shape an addon sends. Everything is optional except an id, a type and a name.
import { countryNamed } from '../shared/countries.js';

const marks = { '&amp;': '&', '&apos;': "'", '&#39;': "'", '&quot;': '"' };
const text = (value, max = 300) => typeof value === 'string' && value.trim() ? value.trim().replace(/&(?:amp|apos|quot|#39);/g, mark => marks[mark]).slice(0, max) : undefined;
const list = value => (Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,|]/) : []).flatMap(item => text(item, 80) ?? []);
const image = value => typeof value === 'string' && /^https?:\/\//i.test(value) && value.length <= 2048 ? value : undefined;

const genreAliases = { 'science fiction': 'sci-fi', scifi: 'sci-fi', 'sci fi': 'sci-fi', romantic: 'romance', animated: 'animation', kids: 'family', children: 'family', suspense: 'thriller', docuseries: 'documentary', historical: 'history', musical: 'music' };
export function normalizeGenres(values) {
  const names = list(values).flatMap(value => value.split(/\s*(?:&|\/|\band\b)\s*/i)).map(value => value.trim().toLowerCase()).filter(Boolean);
  return [...new Set(names.map(name => genreAliases[name] ?? name))].slice(0, 8);
}
// "44 min", "1h 44min", "1:44:00", "PT1H44M" or a bare number of minutes.
export function runtimeMinutes(value) {
  if (typeof value === 'number') return value > 0 && value <= 1000 ? Math.round(value) : undefined;
  if (typeof value !== 'string') return undefined;
  const clock = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value.trim());
  const hours = clock ? clock[1] : /(\d+)\s*h/i.exec(value)?.[1];
  const minutes = clock ? clock[2] : /(\d+)\s*m/i.exec(value)?.[1] ?? (hours ? 0 : /^\s*(\d+)\s*$/.exec(value)?.[1]);
  const total = Number(hours ?? 0) * 60 + Number(minutes ?? 0);
  return total > 0 && total <= 1000 ? total : undefined;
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
  // Newer addons only describe people and genres through `links`.
  const links = category => (Array.isArray(meta.links) ? meta.links : []).filter(link => typeof link?.category === 'string' && link.category.toLowerCase() === category).map(link => link.name);
  const or = (value, category) => list(value).length ? list(value) : list(links(category));
  const rating = Number.parseFloat(meta.imdbRating ?? links('imdb')[0]);
  const released = typeof meta.released === 'string' && Number.isFinite(Date.parse(meta.released)) ? new Date(meta.released).toISOString().slice(0, 10) : undefined;
  const releaseInfo = text(String(meta.releaseInfo ?? meta.year ?? ''), 40);
  const year = Number(/\d{4}/.exec(releaseInfo ?? released ?? '')?.[0]) || undefined;
  const countries = list(meta.country).map(country => countryNamed(country) ?? country);
  const genres = normalizeGenres(or(meta.genres ?? meta.genre, 'genres')), cast = or(meta.cast, 'cast').slice(0, 5), directors = or(meta.director, 'directors').slice(0, 3);
  return JSON.parse(JSON.stringify({
    id, type, name, releaseInfo, released, year, rating: rating > 0 && rating <= 10 ? rating : undefined,
    // How much it is watched just now, on whatever scale the addon has.
    popularity: meta.popularity > 0 ? Math.round(meta.popularity * 1000) / 1000 : undefined,
    imdbId: /^tt\d+$/.test(meta.imdb_id ?? '') ? meta.imdb_id : undefined,
    // Where it is mainly from.
    country: countries[0],
    genres: !genres.includes('anime') && isAnime(genres, countries, [...directors, ...cast]) ? [...genres, 'anime'] : genres, cast, directors,
    runtime: runtimeMinutes(meta.runtime), status: text(meta.status, 40),
    poster: image(meta.poster), background: image(meta.background), description: text(meta.description, 400),
  }));
}
