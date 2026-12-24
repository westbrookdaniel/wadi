// Reads single facts out of whatever shape an addon describes a title in, for the page and the server.

const marks = { '&amp;': '&', '&apos;': "'", '&#39;': "'", '&quot;': '"' }
/** @param {unknown} value */
export const text = (value, max = 300) => typeof value === 'string' && value.trim() ? value.trim().replace(/&(?:amp|apos|quot|#39);/g, mark => marks[mark]).slice(0, max) : undefined
/** @param {unknown} value @returns {string[]} */
export const list = value => (Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,|]/) : []).flatMap(item => text(item, 80) ?? [])

/** Newer addons only describe people, genres and the rating through `links`.
 * @param {any} meta @param {string} category */
export const linked = (meta, category) => list((Array.isArray(meta.links) ? meta.links : []).filter(link => typeof link?.category === 'string' && link.category.toLowerCase() === category).map(link => link.name))
/** @param {unknown} value @param {string[]} others */
const either = (value, others) => list(value).length ? list(value) : others
/** @param {any} meta */
export const genresOf = meta => either(meta.genres ?? meta.genre, linked(meta, 'genres'))
/** @param {any} meta */
export const castOf = meta => either(meta.cast, linked(meta, 'cast'))
/** Out of ten. @param {any} meta @returns {number | undefined} */
export function ratingOf(meta) {
  const rating = Number.parseFloat(meta.imdbRating ?? linked(meta, 'imdb')[0])
  return rating > 0 && rating <= 10 ? rating : undefined
}

/** "44 min", "1h 44min", "1h44", "1.5 h", "1:44:00", "PT1H44M" or a bare number of minutes.
 * @param {unknown} value @returns {number | undefined} */
export function runtimeMinutes(value) {
  if (typeof value === 'number') return value > 0 && value <= 1000 ? Math.round(value) : undefined
  if (typeof value !== 'string') return undefined
  // Cut short, because looking for a unit after a very long row of digits takes forever.
  const said = value.trim().slice(0, 40), clock = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(said)
  const hours = clock ? clock[1] : /(\d+(?:[.,]\d+)?)\s*h/i.exec(said)?.[1].replace(',', '.')
  const minutes = clock ? clock[2] : (/(\d+)\s*m/i.exec(said) ?? (hours ? /h\s*(\d+)$/i : /^(\d+)$/).exec(said))?.[1]
  const total = Math.round(Number(hours ?? 0) * 60 + Number(minutes ?? 0))
  return total > 0 && total <= 1000 ? total : undefined
}
