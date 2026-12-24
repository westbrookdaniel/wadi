// What the rules of a mix are called, for the page that makes one and the server that keeps one.
export const MIX_TITLES = 24
const GENRES = { documentary: 'Documentaries', biography: 'Biographies', short: 'Shorts', 'film-noir': 'Film noir', 'tv-movie': 'TV films', talk: 'Talk shows', 'talk-show': 'Talk shows', 'game-show': 'Game shows', 'reality-tv': 'Reality' }
const capital = value => value.charAt(0).toUpperCase() + value.slice(1)
/** A genre can be several at once: "romance&comedy" is both together. */
export const genreName = value => capital(value.split('&').map(genre => (GENRES[genre.replaceAll(' ', '-')] ?? genre).toLowerCase().replace(/^tv\b/, 'TV')).join(' and '))
const yearsName = ({ from, to }) => from === to ? String(from) : from % 10 === 0 && to === from + 9 ? `${from}s` : `${from}–${to}`
export function ruleName(rule) {
  if (rule.kind === 'genre') return genreName(rule.value)
  if (rule.kind === 'anime') return 'Anime'
  if (rule.kind === 'years') return yearsName(rule)
  if (rule.kind === 'like') return `Like ${rule.name}`
  return rule.kind === 'country' ? `From ${rule.value}` : `With ${rule.value}`
}
export const ruleKey = rule => [rule.kind, rule.value ?? rule.from ?? `${rule.type}:${rule.id}`, rule.to].join(':')

/** "1990s action films", "short episodes", "films and shows from Japan". Empty when there is nothing to say.
 * @param {{ include: any[], type: string, length: string }} mix */
export function mixPhrase({ include, type, length }) {
  const of = kind => include.filter(rule => rule.kind === kind), either = values => values.join(' or ')
  const short = length === 'short'
  const things = type === 'movie' ? 'films' : type === 'series' ? short ? 'episodes' : 'shows' : ''
  const genres = either(of('genre').map(rule => things ? rule.value.replaceAll('&', ' and ').replaceAll('-', ' ').replace('sci fi', 'sci-fi') : genreName(rule.value).replace(/^(?!TV)./, letter => letter.toLowerCase())))
  const what = [either(of('years').map(yearsName)), short && 'short', genres, of('anime').length && 'anime', things].filter(Boolean)
  const where = [...of('country').length ? [`from ${either(of('country').map(rule => rule.value))}`] : [], ...of('person').length ? [`with ${either(of('person').map(rule => rule.value))}`] : [], ...of('like').length ? [`like ${either(of('like').map(rule => rule.name))}`] : []]
  // "1990s" and "from Japan" say nothing about what, so name it.
  if (what.length + where.length && !genres && !of('anime').length && !things) what.push('films and shows')
  return [...what, ...where].join(' ')
}
export function mixName(mix) {
  const phrase = mixPhrase(mix)
  return (phrase ? /^(?!TV)[a-z]/.test(phrase) && mix.include.some(rule => ['country', 'person', 'like'].includes(rule.kind)) ? capital(phrase) : `${capital(phrase)} mix` : 'My mix').slice(0, 120)
}
