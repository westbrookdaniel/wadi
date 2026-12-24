import { countries, countryNamed } from '../../../shared/countries.js'
import { ruleKey } from '../../../shared/mix.js'
import type { Mix, Rule, Words } from './channels'

const plain = (text: string) => text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[’']/g, '').replace(/[^\p{L}\p{N}&]+/gu, ' ').trim()
/** What people call genres, besides the names addons use. */
const ALSO: Record<string, string> = {
  'science fiction': 'sci fi', scifi: 'sci fi', space: 'sci fi', cartoons: 'animation', cartoon: 'animation', animated: 'animation', kids: 'family', children: 'family', childrens: 'family', romantic: 'romance', love: 'romance', funny: 'comedy',
  scary: 'horror', docs: 'documentary', documentaries: 'documentary', biopic: 'biography', biopics: 'biography', biographies: 'biography', historical: 'history', sports: 'sport', musicals: 'musical', whodunnit: 'mystery', whodunit: 'mystery', detective: 'mystery', suspense: 'thriller',
}
const TOGETHER: Record<string, string[]> = { romcom: ['romance', 'comedy'], 'rom com': ['romance', 'comedy'], dramedy: ['comedy', 'drama'] }
const singular = (word: string) => [word, word.replace(/ies$/, 'y'), word.replace(/s$/, '')]

/** The genre an addon would call this, if any of them has it. */
function genreCalled(text: string, words: Words) {
  const known = new Map(words.genres.map(genre => [plain(genre), genre]))
  for (const name of singular(plain(text))) { const genre = known.get(ALSO[name] ?? name) ?? known.get(name); if (genre && genre !== 'anime') return genre }
}
function genreRule(text: string, words: Words): Rule | undefined {
  const name = plain(text), single = genreCalled(text, words)
  if (single) return { kind: 'genre', value: single }
  const parts = name.replace(/ and /g, ' ').split(' '), known = singular(name).map(word => TOGETHER[word]).find(Boolean)
  // Two genres next to each other are one kind of thing: "sci-fi comedy".
  for (const pair of known ? [known] : parts.slice(1).map((_, index) => [parts.slice(0, index + 1).join(' '), parts.slice(index + 1).join(' ')])) {
    const [first, second] = pair.map(word => genreCalled(word, words))
    if (first && second && first !== second) return { kind: 'genre', value: `${first}&${second}` }
  }
}
function yearsRule(text: string): Rule | undefined {
  const name = text.trim().toLowerCase().replace(/^the /, ''), decade = /^((?:19|20)?)(\d)0['’]?s$/.exec(name), span = /^(\d{4})(?:\s*(?:-|–|to)\s*(\d{4}))?$/.exec(name)
  if (decade) { const from = Number(`${decade[1] || (Number(decade[2]) < 3 ? '20' : '19')}${decade[2]}0`); return { kind: 'years', from, to: from + 9 } }
  if (!span) return
  const from = Number(span[1]), to = Number(span[2] ?? span[1])
  return from >= 1900 && to <= 2099 && from <= to ? { kind: 'years', from, to } : undefined
}
const countryRule = (text: string, words: Words): Rule | undefined => {
  const name = text.trim().replace(/^from (?:the )?/i, ''), value = countryNamed(name) ?? words.countries.find(country => plain(country) === plain(name))
  return value ? { kind: 'country', value } : undefined
}
const hasAnime = (words: Words) => words.genres.some(genre => genre === 'anime' || genre === 'animation')

/** Rules that what was typed could mean, best first. Titles only when they can be used. */
export function matchRules(typed: string, words: Words, { titles = true } = {}): Rule[] {
  const text = plain(typed), found: Rule[] = []
  if (!text) return []
  const liked = /^like /i.test(typed.trimStart()) ? text.replace(/^like ?/, '') : null
  const starts = (name: string, from = text) => { const known = plain(name); return known.startsWith(from) ? 2 : ` ${known}`.includes(` ${from}`) ? 1 : 0 }
  const best = (names: string[], most: number, from = text) => names.map(name => ({ name, rank: starts(name, from) })).filter(item => item.rank).sort((a, b) => b.rank - a.rank).slice(0, most).map(item => item.name)
  if (liked === null) {
    if (hasAnime(words) && (starts('anime') || text === 'animes')) found.push({ kind: 'anime' })
    const exact = [genreRule(typed, words), yearsRule(typed), countryRule(typed, words)]
    for (const rule of exact) if (rule) found.push(rule)
    for (const value of best(words.genres.filter(genre => genre !== 'anime'), 4)) found.push({ kind: 'genre', value })
    if (/^(?:19|20)\d?$/.test(text)) for (const year of [2020, 2010, 2000, 1990, 1980, 1970, 1960, 1950]) if (String(year).startsWith(text)) found.push({ kind: 'years', from: year, to: year + 9 })
    const from = text.replace(/^from (?:the )?/, '')
    if (from.length > 1) for (const value of [...countries.filter(({ name, others }) => [name, ...others].some(word => starts(word, from) === 2)).map(item => item.name), ...best(words.countries, 3, from)].slice(0, 3)) found.push({ kind: 'country', value })
    const who = text.replace(/^with /, '')
    if (who.length > 1) for (const value of best(words.people, 4, who)) found.push({ kind: 'person', value })
  }
  const about = liked ?? text
  if (titles && about.length > 1) for (const title of words.titles.map(item => ({ item, rank: starts(item.name, about) })).filter(entry => entry.rank).sort((a, b) => b.rank - a.rank || a.item.name.length - b.item.name.length).slice(0, liked === null ? 3 : 6)) found.push({ kind: 'like', type: title.item.type, id: title.item.id, name: title.item.name })
  return [...new Map(found.map(rule => [ruleKey(rule), rule])).values()].slice(0, 8)
}

const FILLER = new Set(['the', 'my', 'a', 'and', 'or', '&', 'of', 'from', 'with', 'best', 'all', 'channel', 'tv', 'television', 'mix', 'time', 'only', 'great', 'good'])
const FILMS = new Set(['film', 'films', 'movie', 'movies', 'cinema']), SHOWS = new Set(['show', 'shows', 'series', 'episodes', 'episode'])
/** The mix a channel's name asks for, or null unless every word of it is understood. */
export function mixFromName(name: string, words: Words): Partial<Mix> | null {
  const parts = name.trim().replace(/[,/+·|]/g, ' & ').replace(/&/g, ' & ').split(/\s+/).filter(Boolean), include: Rule[] = []
  let films = false, shows = false, length: Mix['length'] = 'any'
  if (!parts.length || parts.length > 8) return null
  for (let at = 0; at < parts.length;) {
    let rule: Rule | undefined, used = 0
    for (let size = Math.min(4, parts.length - at); size && !rule; size--) {
      const text = parts.slice(at, at + size).join(' '), low = plain(text)
      if (size === 1 && (FILLER.has(low) || low === 'short' || low === 'shorts')) break
      rule = low === 'anime' || low === 'animes' ? hasAnime(words) ? { kind: 'anime' } : undefined
        // "Comedy and horror" is some of each, "horror comedy" is both at once.
        : yearsRule(text) ?? (/ (?:and|or|&) /i.test(text) ? undefined : genreRule(text, words)) ?? countryRule(text, words) ?? (size > 1 ? personCalled(low, words) : undefined)
      used = size
    }
    if (rule) { include.push(rule); at += used; continue }
    const word = plain(parts[at]), drama = /^(k|j|c)[ -]?dramas?$/.exec(word)
    if (drama && genreCalled('drama', words)) include.push({ kind: 'country', value: { k: 'South Korea', j: 'Japan', c: 'China' }[drama[1] as 'k'] }, { kind: 'genre', value: 'drama' })
    else if (FILMS.has(word)) films = true
    else if (SHOWS.has(word)) shows = true
    else if (word === 'short' || word === 'shorts') length = 'short'
    else if (!FILLER.has(word)) return null
    at++
  }
  // Short things are episodes, unless it says films.
  const type = films === shows ? length === 'short' && !films ? 'series' : 'both' : films ? 'movie' : 'series'
  return include.length || type !== 'both' ? { include: [...new Map(include.map(rule => [ruleKey(rule), rule])).values()], type, length } : null
}
const personCalled = (name: string, words: Words): Rule | undefined => { const value = words.people.find(person => plain(person) === name); return value ? { kind: 'person', value } : undefined }
