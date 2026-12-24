import { describe, expect, it } from 'vitest'

import {
  readLastSeason, saveLastSeason, formatEpisodeReleaseDate,
  seasonToSearchParam,
} from './series-url-state'

describe('series URL state helpers', () => {
  it('serializes season to search params', () => {
    expect(seasonToSearchParam(2)).toBe('2')
    expect(seasonToSearchParam(0)).toBe('special')
    expect(seasonToSearchParam(null)).toBe('extras')
  })
})

it('keeps remembered seasons isolated by profile and show, including specials', () => {
  saveLastSeason('a', 'show', 0)
  expect(readLastSeason('a', 'show')).toBe(0)
  expect(readLastSeason('b', 'show')).toBeUndefined()
  expect(readLastSeason('a', 'another-show')).toBeUndefined()
  saveLastSeason('a', 'show', null)
  expect(readLastSeason('a', 'show')).toBeNull()
})
it('omits missing and invalid release dates', () => {
  expect(formatEpisodeReleaseDate(undefined)).toBeNull()
  expect(formatEpisodeReleaseDate('invalid')).toBeNull()
})
