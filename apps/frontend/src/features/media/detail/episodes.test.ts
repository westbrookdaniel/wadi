import { describe, expect, it } from 'vitest'
import type { WatchState } from '@/api/types'
import { comesOut, episodeName, episodeStatus, formatMinutes, inSeason, parseEpisodes, upToEpisode, watchStates } from './episodes'
import type { Episode } from './types'

const ep = (season: number | null, episode: number | null, more: Partial<Episode> = {}): Episode => ({ id: `${season}:${episode}`, title: `Part ${episode}`, season, episode, ...more })
const state = (video: string, minutesAgo: number, more: Partial<WatchState> = {}): WatchState => ({ media_type: 'series', media_id: 'show', video_id: video, watched: true, position_seconds: 0, duration_seconds: null, updated_at: new Date(1e12 - minutesAgo * 60000).toISOString(), ...more })
const paused = (video: string, minutesAgo: number) => state(video, minutesAgo, { watched: false, position_seconds: 600 })

describe('the episode someone is up to', () => {
  // In no particular order, as addons send them.
  const show = [ep(0, 1), ep(2, 2), ep(1, 1), ep(1, 2), ep(1, 3), ep(2, 1), ep(null, 1)]
  const upTo = (...items: WatchState[]) => upToEpisode(show, watchStates(show, items))?.id
  it('is nothing for a show not begun, or seen to the end', () => {
    expect(upTo()).toBeUndefined()
    expect(upTo(...['1:1', '1:2', '1:3', '2:1', '2:2'].map((id, index) => state(id, 9 - index)))).toBeUndefined()
  })
  it('is the one stopped in the middle of, or else the next', () => {
    expect(upTo(state('1:1', 9), paused('1:2', 5))).toBe('1:2')
    expect(upTo(state('1:1', 9))).toBe('1:2')
  })
  it('goes on into the next season, but not into the specials', () => {
    expect(upTo(state('1:3', 1))).toBe('2:1')
    expect(upTo(state('2:2', 1))).toBeUndefined()
    expect(upTo(state('0:1', 1))).toBeUndefined()
  })
  it('passes over ones already seen, and follows the latest and not the furthest', () => {
    expect(upTo(state('1:2', 9), state('1:1', 1))).toBe('1:3')
    expect(upTo(state('2:1', 9), state('1:1', 1))).toBe('1:2')
  })
  it('leaves one given up on for later ones, unless it was picked up again', () => {
    expect(upTo(paused('1:1', 9), state('1:2', 5))).toBe('1:3')
    expect(upTo(paused('1:1', 2), state('1:2', 5))).toBe('1:1')
    expect(upTo(paused('1:1', 9), paused('2:1', 3))).toBe('2:1')
  })
  it('starts over from the beginning with someone who does, whatever was looked at once', () => {
    expect(upTo(paused('2:1', 9), state('1:1', 5))).toBe('1:2')
    // Everything seen before, and now again.
    const seen = ['1:1', '1:2', '1:3', '2:1', '2:2'].map((id, index) => state(id, 99 - index))
    expect(upTo(...seen.slice(1), state('1:1', 1))).toBe('1:2')
  })
  it('is not held up by a special', () => {
    const more = [...show, ep(0, 2)], place = (...items: WatchState[]) => upToEpisode(more, watchStates(more, items))?.id
    expect(place(paused('0:1', 9), state('1:1', 5))).toBe('1:2')
    expect(place(state('1:1', 9), paused('0:1', 5))).toBe('0:1')
    expect(place(state('1:1', 9), state('0:1', 5))).toBe('0:2')
    expect(place(paused('1:2', 9), state('0:1', 6), state('0:2', 5))).toBe('1:2')
  })
  it('knows an episode by any of its ids, and believes the last word', () => {
    const merged = [ep(1, 1, { id: 'a', videoIds: ['a', 'b'] }), ep(1, 2, { id: 'c', videoIds: ['c'] })]
    expect(upToEpisode(merged, watchStates(merged, [paused('a', 9), state('b', 2)]))?.id).toBe('c')
  })
  it('orders a season of two hundred', () => {
    const many = Array.from({ length: 200 }, (_, index) => ep(1, 200 - index))
    expect(inSeason(many, 1).map(item => item.episode).slice(8, 11)).toEqual([9, 10, 11])
    expect(upToEpisode(many, watchStates(many, [state('1:149', 1)]))?.episode).toBe(150)
  })
})

it('names an episode once', () => {
  expect(episodeName(ep(1, 4, { title: 'The Depot' }))).toBe('4. The Depot')
  for (const title of ['Episode 4', 'S1 E4', 'S01E04', 'E4']) expect(episodeName(ep(1, 4, { title }))).toBe('Episode 4')
  expect(episodeName(ep(1, 4, { title: 'Episode One' }))).toBe('4. Episode One')
  expect(episodeName(ep(null, null, { title: 'Extra' }))).toBe('Extra')
  expect(parseEpisodes({ videos: [{ id: 'x', season: '1', episode: '4' }, { id: '' }, null, { id: 'y' }] }).map(episodeName)).toEqual(['Episode 4', 'y'])
})

describe('running times', () => {
  const line = (item?: WatchState, usual?: number) => episodeStatus(ep(1, 1), item, usual).line
  it('reads in hours and minutes', () => { expect([47, 60, 112, 0.4].map(formatMinutes)).toEqual(['47 min', '1 h', '1 h 52 min', '1 min']) })
  it('says what is usual for the show until the real length is known, and nothing when neither is', () => {
    expect(line(undefined, 47)).toBe('47 min')
    expect(line(state('1:1', 1, { duration_seconds: 2640 }), 47)).toBe('44 min')
    expect(line()).toBeUndefined()
    // A trailer played in place of it.
    expect(line(state('1:1', 1, { duration_seconds: 90 }), 47)).toBe('47 min')
    expect(line(state('1:1', 1, { duration_seconds: 240 }), 5)).toBe('4 min')
    // A sample, a whole season in one file, and a clip of a show nobody gave a length for.
    expect(line(state('1:1', 1, { duration_seconds: 600 }), 47)).toBe('47 min')
    expect(line(state('1:1', 1, { duration_seconds: 28800 }), 47)).toBe('47 min')
    expect(line(state('1:1', 1, { duration_seconds: 90 }))).toBeUndefined()
    expect(line(state('1:1', 1, { duration_seconds: 5400 }), 22)).toBe('1 h 30 min')
  })
  it('counts down what is left', () => {
    const at = (position_seconds: number, duration_seconds: number | null = 2820) => state('1:1', 1, { watched: false, position_seconds, duration_seconds })
    expect(episodeStatus(ep(1, 1), at(1740), 47)).toMatchObject({ line: '18 min left', progress: 1740 / 2820, watched: false })
    expect(line(at(2819))).toBe('1 min left')
    expect(line(at(1801, 2821))).toBe('17 min left')
    expect(line(at(600, null), 47)).toBe('37 min left')
    expect(episodeStatus(ep(1, 1), at(600, null), undefined)).toMatchObject({ line: undefined, progress: 0 })
  })
})

describe('when an episode comes out', () => {
  // A Wednesday, early in the evening.
  const now = new Date(2026, 0, 14, 18), out = (released?: string, more = {}) => comesOut(ep(1, 1, { released, ...more }), now)
  const day = (value: string, options: Intl.DateTimeFormatOptions) => new Date(`${value}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', ...options })
  it('is a weekday within the week, then a date, with the year when that is far off', () => {
    expect(out('2026-01-16')).toBe(day('2026-01-16', { weekday: 'long' }))
    expect(out('2026-01-16T00:00:00.000Z')).toBe(out('2026-01-16'))
    expect(out(new Date(2026, 0, 16, 21).toISOString())).toBe(out('2026-01-16'))
    // The same weekday next week would read as today.
    expect(out('2026-01-21')).toBe(day('2026-01-21', { day: 'numeric', month: 'short' }))
    expect(out('2026-03-12')).toBe(day('2026-03-12', { day: 'numeric', month: 'short' }))
    expect(out('2027-03-12')).toContain('2027')
  })
  it('is today or tomorrow by the viewer’s own clock', () => {
    expect(out('2026-01-14')).toBe('Today'); expect(out(new Date(2026, 0, 14, 21).toISOString())).toBe('Today'); expect(out('2026-01-15')).toBe('Tomorrow')
  })
  it('is nothing once it is out, or when nobody knows', () => {
    for (const released of ['2026-01-13', new Date(2026, 0, 14, 17).toISOString(), 'soon', '2027', undefined]) expect(out(released)).toBeUndefined()
    expect(out('2026-03-12', { releaseConflicting: true })).toBeUndefined()
  })
  it('gives way to what was watched of it', () => {
    const early = ep(1, 1, { released: '2026-01-16' })
    expect(episodeStatus(early, undefined, 47, now)).toMatchObject({ soon: true }); expect(episodeStatus(early, state('1:1', 1), 47, now)).toMatchObject({ soon: false, line: '47 min' })
  })
})
