import { expect, it } from 'vitest'
import { titleFacts } from './title-facts'

const of = (type: string, raw: Record<string, unknown>, releaseInfo?: string) => titleFacts({ id: 'one', type, name: 'One', releaseInfo, raw })
it('says the year, a film’s length, the main genre and the rating', () => {
  expect(of('movie', { runtime: '112 min', genres: ['Drama', 'Comedy'], imdbRating: '7.60' }, '2019')).toEqual({ facts: ['2019', '1 h 52 min', 'Drama'], rating: '7.6' })
  expect(of('series', { runtime: '47 min', links: [{ category: 'Genres', name: 'Mystery' }, { category: 'imdb', name: '8.3' }] }, '2018–2021')).toEqual({ facts: ['2018', 'Mystery'], rating: '8.3' })
})
it('leaves out what is missing or makes no sense', () => {
  expect(of('movie', { runtime: 'N/A', genres: [], imdbRating: 'N/A' })).toEqual({ facts: [], rating: undefined })
  expect(of('tv', { imdbRating: 0 }, 'Live')).toEqual({ facts: ['Live'], rating: undefined })
})
