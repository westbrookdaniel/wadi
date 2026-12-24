import { expect, it } from 'vitest'
import { dayLabel, defaultReleasePreferences, episodeLine, groupByShow, releaseDay, selectReleases, withReleaseSlot, type Release } from './release-feed'
const release = (id: string, released: string, overrides: Partial<Release['episode']> = {}, show = id): Release => ({ show: { media_id: show, title: show, poster: null }, episode: { id, title: id, season: 1, episode: 1, released, releasePrecision: 'date', releaseState: 'released', releaseConflicting: false, watched: false, position_seconds: 0, videoIds: [id], addonIds: ['provider'], ...overrides } })
const select = (rows: Release[], now: string, preferences = {}) => selectReleases(rows, { ...defaultReleasePreferences, ...preferences }, Date.parse(now)).map(row => row.episode.id)
it('lists what is out, newest first, without conflicts, old releases, specials or anything still to come', () => {
  const rows = [release('old', '2026-08-01'), release('special', '2026-09-18', { season: 0 }), release('conflict', '2026-09-19', { releaseConflicting: true }), release('earlier', '2026-09-12'), release('recent', '2026-09-18'), release('soon', '2026-09-22'), release('undated', '', { released: null as unknown as string })]
  expect(select(rows, '2026-09-20')).toEqual(['recent', 'earlier'])
  expect(select(rows, '2026-09-20', { days: 7, includeSpecials: true })).toEqual(['recent', 'special'])
})
it('bounds traffic and prevents cancelled queued requests from starting', async () => {
  const unlock: (() => void)[] = []
  const running = Array.from({ length: 4 }, () => withReleaseSlot(new AbortController().signal, () => new Promise<void>(resolve => unlock.push(resolve))))
  await Promise.resolve()
  const controller = new AbortController()
  let called = false
  const queued = withReleaseSlot(controller.signal, async () => { called = true })
  const rejected = expect(queued).rejects.toMatchObject({ name: 'AbortError' })
  controller.abort()
  await rejected
  expect(called).toBe(false)
  unlock.forEach(resolve => resolve())
  await Promise.all(running)
  await expect(withReleaseSlot(new AbortController().signal, async () => 'next')).resolves.toBe('next')
})
it('lists a date without a time once that day has ended in UTC, and an exact time at that moment', () => {
  const day = [release('day', '2026-09-20')], time = [release('time', '2026-09-20T18:00:00Z', { releasePrecision: 'instant' })]
  expect(select(day, '2026-09-20T23:59:00Z')).toEqual([]); expect(select(day, '2026-09-21T00:01:00Z')).toEqual(['day'])
  expect(select(time, '2026-09-20T17:59:00Z')).toEqual([]); expect(select(time, '2026-09-20T18:00:00Z')).toEqual(['time'])
})
it('keeps one line per show at its newest episode, with its episodes in the order to watch them', () => {
  const rows = [release('b3', '2026-09-18', { episode: 3 }, 'b'), release('a1', '2026-09-17', {}, 'a'), release('b2', '2026-09-16', { episode: 2 }, 'b'), release('b1', '2026-09-16', { episode: 1 }, 'b')]
  expect(groupByShow(rows).map(({ show, episodes }) => [show.title, ...episodes.map(episode => episode.id)])).toEqual([['b', 'b1', 'b2', 'b3'], ['a', 'a1']])
})
it('names days for the viewer', () => {
  const now = new Date(2026, 8, 20, 12), label = (day: number) => dayLabel(new Date(2026, 8, day).getTime(), now)
  expect([20, 19].map(label)).toEqual(['Today', 'Yesterday'])
  expect(label(14)).toBe(new Date(2026, 8, 14).toLocaleDateString(undefined, { weekday: 'long' }))
  expect(label(13)).toMatch(/13/); expect(label(13)).not.toMatch(/2026/)
  expect(dayLabel(new Date(2025, 11, 30).getTime(), now)).toMatch(/2025/)
  // A date without a time is that date everywhere.
  expect(releaseDay(release('a', '2026-09-18').episode)).toBe(new Date(2026, 8, 18).getTime())
})
it('writes only what is known about an episode', () => {
  const line = (overrides: Partial<Release['episode']>) => episodeLine(release('Pilot', '2026-09-18', overrides).episode)
  expect(line({ season: 1, episode: 9, title: 'The Lamp Room' })).toBe('S1 E9, The Lamp Room')
  expect(line({ season: null, title: 'Live' })).toBe('Live'); expect(line({ title: 'S1 E1' })).toBe('S1 E1')
})
