import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillSchedule, instant, keepUntilNow, pruneSchedule, retime, slotTimes } from './schedule.js';

const at = value => Date.parse(value) / 1000;
const MIN = 60, HOUR = 3600, DAY = 24 * HOUR;
const now = at('2030-06-03T18:00:00Z'); // a Monday
const show = (key, count, minutes, watched = 0) => ({ key, episodes: Array.from({ length: count }, (_, index) => ({ video: `${key}-${index + 1}`, seconds: minutes * MIN, watched: index < watched })) });
const main = (order, ...shows) => ({ id: 'main', order, shows });
const slot = (id, shows, more = {}) => ({ id, order: 'inOrder', shows, days: [0, 1, 2, 3, 4, 5, 6], start: '20:30', count: 2, ...more });
const blank = { items: [], aired: {} };
const fill = (lanes, more = {}, from = blank) => fillSchedule(from, { lanes, timeZone: 'UTC', salt: 'seed', now, until: now + 7 * DAY, ...more });
const end = item => item.start + item.seconds;
const videos = items => items.map(item => item.video);
function backToBack(items) { for (let index = 1; index < items.length; index++) assert.equal(items[index].start, end(items[index - 1]), `item ${index} follows on`); }

test('a week of programmes runs back to back, whole, and the same every time', () => {
  const lanes = [main('shuffle', show('a', 12, 24), show('b', 5, 51), show('film', 1, 104))];
  const { items } = fill(lanes);
  assert.equal(items[0].start, now);
  assert.ok(end(items.at(-1)) >= now + 7 * DAY && items.at(-1).start < now + 7 * DAY);
  backToBack(items);
  assert.equal(new Set(items.map(item => item.id)).size, items.length);
  assert.deepEqual(fill(lanes).items, items);
  assert.notDeepEqual(videos(fill(lanes, { salt: 'other' }).items), videos(items));
});

test('shuffle plays everything before repeating, and does not play one show twice running', () => {
  const { items } = fill([main('shuffle', show('a', 10, 30), show('b', 10, 30), show('c', 10, 30))]);
  for (let index = 1; index < items.length; index++) assert.notEqual(items[index].key, items[index - 1].key);
  assert.equal(new Set(videos(items.slice(0, 30))).size, 30);
  // The next day's programmes, planned later, do not open with what has just been on.
  const more = fill([main('shuffle', show('a', 10, 30))], { salt: 'x', until: now + 4 * HOUR });
  const longer = fill([main('shuffle', show('a', 10, 30))], { salt: 'y', until: now + 6 * HOUR }, more);
  assert.equal(new Set(videos(longer.items.slice(4, 10))).size, 6);
});

test('in order: shows take turns, carry on over a rebuild, a new week and dropped history, and start again at the end', () => {
  const lanes = [main('inOrder', show('a', 3, 60), show('b', 40, 60))];
  const first = fill(lanes, { until: now + 6 * HOUR });
  assert.deepEqual(videos(first.items), ['a-1', 'b-1', 'a-2', 'b-2', 'a-3', 'b-3']);
  const later = now + 6 * HOUR - 1, pruned = pruneSchedule(first, now + 5 * HOUR);
  assert.deepEqual(videos(pruned.items), ['b-3']);
  assert.deepEqual(videos(fill(lanes, { now: later, until: now + 9 * HOUR }, pruned).items), ['b-3', 'a-1', 'b-4', 'a-2']);
});

test('where I’m up to follows real progress, not what went out unwatched', () => {
  const shows = watched => [main('upTo', show('a', 6, 60, watched), show('b', 2, 60, 2))];
  const first = fill(shows(2), { until: now + 6 * HOUR });
  // b is finished, so it stays out. a runs to its end and then everything goes round again.
  assert.deepEqual(videos(first.items).slice(0, 4), ['a-3', 'a-4', 'a-5', 'a-6']);
  assert.equal(first.items.length, 6);
  // Next day nothing was watched: a-3 comes back.
  const tomorrow = now + DAY, kept = keepUntilNow(first, tomorrow);
  assert.equal(fill(shows(2), { now: tomorrow, until: tomorrow + HOUR }, kept).items.at(-1).video, 'a-3');
  // While a-3 is on, what follows is a-4.
  assert.deepEqual(videos(fill(shows(2), { now: now + MIN, until: now + 2 * HOUR }, keepUntilNow(first, now + MIN)).items), ['a-3', 'a-4']);
});

test('a time slot plays its episodes at its time, then the usual mix comes back', () => {
  const lanes = [main('shuffle', show('short', 30, 10), show('long', 8, 50)), slot('s1', [show('late', 20, 47)])];
  const { items } = fill(lanes);
  backToBack(items);
  const slots = items.filter(item => item.lane === 's1');
  assert.equal(slots.length, 14);
  assert.deepEqual(videos(slots).slice(0, 4), ['late-1', 'late-2', 'late-3', 'late-4']);
  for (const item of slots.filter(entry => entry.left === 1)) {
    const late = item.start - item.at;
    // Shuffle looks for something that fits the gap, so this mix is never far out.
    assert.ok(late >= -120 && late < 50 * MIN, `starts ${late}s off`);
  }
  assert.equal(items[items.findIndex(item => item.lane === 's1') + 2].lane, 'main');
});

test('when the programme before it overruns, a slot starts late and nothing is cut', () => {
  const { items } = fill([main('inOrder', show('film', 3, 170)), slot('s1', [show('late', 4, 30)])], { until: now + 5 * HOUR });
  assert.deepEqual(items.map(item => [item.lane, (item.start - now) / MIN]), [['main', 0], ['s1', 170], ['s1', 200], ['main', 230]]);
  assert.equal(items[1].at, now + 150 * MIN);
});

test('changing a channel keeps what is on, finishes a slot that has begun, and plays one that fell due meanwhile', () => {
  const lanes = [main('inOrder', show('film', 3, 170)), slot('s1', [show('late', 9, 30)], { count: 3 })];
  const first = fill(lanes);
  const during = now + 175 * MIN; // first of three slot episodes
  const rebuilt = fill(lanes, { now: during, salt: 'new' }, keepUntilNow(first, during));
  assert.deepEqual(rebuilt.items.slice(0, 5).map(item => item.video), ['film-1', 'late-1', 'late-2', 'late-3', 'film-2']);
  const before = now + 160 * MIN; // the slot is due but the film is still on
  assert.deepEqual(fill(lanes, { now: before }, keepUntilNow(first, before)).items.slice(0, 3).map(item => item.lane), ['main', 's1', 's1']);
  // A slot that has already been on does not come round twice.
  const after = now + 265 * MIN, again = fill(lanes, { now: after }, keepUntilNow(first, after));
  assert.equal(again.items.filter(item => item.lane === 's1' && item.at === now + 150 * MIN).length, 3);
});

test('slots cross midnight and land on the day they start', () => {
  const lanes = [main('shuffle', show('short', 30, 10)), slot('fri', [show('late', 9, 40)], { days: [4], start: '23:30', count: 3 }), slot('sat', [show('early', 9, 30)], { days: [5], start: '00:30', count: 1 })];
  const slots = fill(lanes).items.filter(item => item.lane !== 'main');
  assert.equal(slots[0].at, at('2030-06-07T23:30:00Z'));
  assert.equal(slots.at(-1).at, at('2030-06-08T00:30:00Z'));
  assert.ok(slots.at(-1).start >= end(slots[2]), 'the later slot waits for the one still running');
});

test('slots keep wall clock time over daylight saving changes', () => {
  const london = 'Europe/London';
  assert.equal(instant(at('2030-03-30T20:30:00Z'), london), at('2030-03-30T20:30:00Z'));
  assert.equal(instant(at('2030-03-31T20:30:00Z'), london), at('2030-03-31T19:30:00Z'));
  // 1:30 does not exist that night, so it is an hour later on the clock. In autumn it happens twice, and the first counts.
  assert.equal(instant(at('2030-03-31T01:30:00Z'), london), at('2030-03-31T01:30:00Z'));
  assert.equal(instant(at('2030-10-27T01:30:00Z'), london), at('2030-10-27T00:30:00Z'));
  assert.equal(instant(at('2030-07-01T09:00:00Z'), 'Asia/Kolkata'), at('2030-07-01T03:30:00Z'));
  const times = slotTimes([{ days: [5, 6, 0], start: '20:30' }], london, at('2030-03-30T00:00:00Z'), at('2030-04-02T00:00:00Z'));
  assert.deepEqual(times.map(item => new Date(item.at * 1000).toISOString().slice(0, 16)), ['2030-03-30T20:30', '2030-03-31T19:30', '2030-04-01T19:30']);
  const sydney = slotTimes([{ days: [0], start: '00:15' }], 'Australia/Sydney', now, now + 14 * DAY);
  assert.deepEqual(sydney.map(item => new Date(item.at * 1000).toISOString().slice(0, 16)), ['2030-06-09T14:15', '2030-06-16T14:15']);
});

test('real lengths move later programmes without changing the lineup', () => {
  const lanes = [main('shuffle', show('a', 30, 30), show('b', 30, 30))], plain = fill(lanes, { until: now + 5 * HOUR });
  const [current, next] = plain.items, later = now + 10 * MIN;
  const lengths = new Map([[`${current.key}|${current.video}`, 26 * MIN], [`${next.key}|${next.video}`, 33 * MIN]]);
  const timed = retime(plain, lengths, { slots: [], timeZone: 'UTC', now: later });
  assert.equal(timed.items[0].seconds, 26 * MIN);
  assert.equal(timed.items[2].start, now + 59 * MIN);
  assert.deepEqual(timed.items.map(item => [item.id, item.video]), plain.items.slice(0, timed.items.length).map(item => [item.id, item.video]));
  backToBack(timed.items);
  assert.equal(retime(plain, new Map(), { slots: [], timeZone: 'UTC', now: later }), plain);
  // Shorter than the time already gone: it ends now.
  assert.equal(end(retime(plain, new Map([[`${current.key}|${current.video}`, 5 * MIN]]), { slots: [], timeZone: 'UTC', now: later }).items[0]), later);
  // Slots stay at their time.
  const slots = [slot('s1', [show('late', 9, 40)])], withSlot = fill([lanes[0], ...slots]);
  const moved = retime(withSlot, new Map([[`${withSlot.items[0].key}|${withSlot.items[0].video}`, 21 * MIN]]), { slots, timeZone: 'UTC', now: later });
  const first = moved.items.find(item => item.lane === 's1');
  assert.equal(first.at, withSlot.items.find(item => item.lane === 's1').at);
  assert.ok(first.start >= first.at - 120 && first.start < first.at + 30 * MIN);
  backToBack(moved.items);
});

test('empty and tiny channels do not go wrong', () => {
  assert.deepEqual(fill([main('shuffle')]).items, []);
  assert.deepEqual(fill([main('upTo', { key: 'x', episodes: [] })]).items, []);
  const loop = fill([main('shuffle', show('only', 1, 90))], { until: now + 5 * HOUR });
  assert.equal(loop.items.length, 4);
  assert.ok(fill([main('shuffle', show('tiny', 1, 1))]).items.length <= 1000);
  const slotOnly = fill([main('shuffle'), slot('s1', [show('late', 4, 30)])]);
  assert.equal(slotOnly.items[0].start, now + 150 * MIN);
  // Not opened for weeks: it picks up from now, it does not fill in the past.
  const late = fill([main('inOrder', show('a', 5, 60))], { now: now + 30 * DAY, until: now + 30 * DAY + 2 * HOUR }, loop);
  assert.equal(late.items[4].start, now + 30 * DAY);
});

test('a slot waiting behind another late slot is not lost when times move', () => {
  const daily = (id, start) => slot(id, [show(id, 5, 45)], { days: [0, 1, 2, 3, 4, 5, 6], start, count: 1 });
  const slots = [daily('s1', '20:00'), daily('s2', '20:30')], lanes = [main('inOrder', show('film', 5, 150)), ...slots];
  const first = fill(lanes), order = schedule => schedule.items.slice(0, 3).map(item => item.lane);
  assert.deepEqual(order(first), ['main', 's1', 's2']);
  const during = first.items[1].start + MIN, playing = first.items[1];
  assert.deepEqual(order(retime(first, new Map([[`${playing.key}|${playing.video}`, 40 * MIN]]), { slots, timeZone: 'UTC', now: during })), ['main', 's1', 's2']);
  assert.deepEqual(order(fill(lanes, { now: during }, keepUntilNow(first, during))), ['main', 's1', 's2']);
  // The film on now turns out to be over already: it ends now, and both slots that waited for it follow.
  const film = first.items[0], late = film.start + 140 * MIN;
  const over = retime(first, new Map([[`${film.key}|${film.video}`, 100 * MIN]]), { slots, timeZone: 'UTC', now: late });
  assert.deepEqual(order(over), ['main', 's1', 's2']);
  assert.equal(over.items[1].start, late);
});
