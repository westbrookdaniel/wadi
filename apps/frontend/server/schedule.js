// The timetable of a channel. Pure: the same lanes, seed and clock always give the same schedule.
//
// Times are whole seconds since 1970. A lane is something that can supply programmes:
// `main` is the usual mix and every time slot has its own.
//   { id, order, shows: [{ key, episodes: [{ video, seconds, watched, ... }] }] }   (slots add days, start, count)
// A schedule is { items, aired }. Items run back to back; `aired` remembers how far each
// show had got in the items that have since been dropped.
import { hash } from './ranking.js';

const EARLY = 120, LOOKAHEAD = 8, MAX_ITEMS = 1000;
const end = item => item.start + item.seconds;

function shuffled(list, seed) {
  const out = [...list];
  for (let index = out.length - 1; index > 0; index--) {
    const other = Math.floor(hash(`${seed}:${index}`) * (index + 1));
    [out[index], out[other]] = [out[other], out[index]];
  }
  return out;
}

const formats = new Map();
function wallClock(seconds, timeZone) {
  if (!formats.has(timeZone)) formats.set(timeZone, new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
  const part = Object.fromEntries(formats.get(timeZone).formatToParts(seconds * 1000).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second) / 1000;
}
/** A wall clock time as an instant. Skipped by a clock change, it moves on by the change; repeated, it is the first one. */
export function instant(wall, timeZone) {
  const offset = at => wallClock(at, timeZone) - at;
  const before = offset(wall - 86400), after = offset(wall + 86400);
  const exact = [wall - before, wall - after].filter(at => wallClock(at, timeZone) === wall);
  return exact.length ? Math.min(...exact) : wall - before;
}

/** Every time a slot comes round between two instants, in order. Days run from Monday (0) to Sunday (6). */
export function slotTimes(slots, timeZone, from, until) {
  const times = [];
  for (let day = Math.floor(wallClock(from, timeZone) / 86400) - 1; day * 86400 <= wallClock(until, timeZone); day++) {
    for (const slot of slots) if (slot.days.includes((day + 3) % 7)) {
      const [hours, minutes] = slot.start.split(':').map(Number);
      const at = instant(day * 86400 + hours * 3600 + minutes * 60, timeZone);
      if (at >= from && at < until) times.push({ slot, at });
    }
  }
  return times.sort((a, b) => a.at - b.at || slots.indexOf(a.slot) - slots.indexOf(b.slot));
}

function shuffle(lane, { salt, items }) {
  const recent = new Map(lane.shows.map(show => [show.key, []]));
  const remember = (key, video) => recent.get(key)?.push(video);
  for (const item of items) remember(item.key, item.video);
  const decks = new Map();
  let round = 0, order = [], previous = items.at(-1)?.key;
  const draw = () => {
    if (!order.length) {
      order = shuffled(lane.shows, `${salt}:${lane.id}:${round++}`);
      if (order.length > 1 && order[0].key === previous) order.push(order.shift());
    }
    const show = order.shift();
    previous = show.key;
    if (!decks.get(show.key)?.length) {
      // Everything plays once before anything repeats, and what was on lately waits its turn.
      const lately = new Set(show.episodes.length > 1 ? recent.get(show.key).slice(-Math.ceil(show.episodes.length / 2)) : []);
      const deck = shuffled(show.episodes, `${salt}:${show.key}:${round}`);
      decks.set(show.key, [...deck.filter(episode => !lately.has(episode.video)), ...deck.filter(episode => lately.has(episode.video))]);
    }
    const episode = decks.get(show.key).shift();
    remember(show.key, episode.video);
    return { key: show.key, ...episode };
  };
  const queue = [];
  return gap => {
    while (queue.length < (gap === Infinity ? 1 : LOOKAHEAD)) queue.push(draw());
    return queue.splice(Math.max(0, queue.findIndex(item => item.seconds <= gap + EARLY)), 1)[0];
  };
}

/** Shows take turns, each carrying on from its own last episode. */
function takingTurns(shows, startAfter, nextOf) {
  let turn = shows.findIndex(show => show.key === startAfter) + 1;
  return () => {
    for (let tried = 0; tried < shows.length; tried++) {
      const show = shows[(turn + tried) % shows.length], episode = nextOf(show);
      if (episode) { turn = (turn + tried + 1) % shows.length; return { key: show.key, ...episode }; }
    }
    return null;
  };
}
function inOrder(lane, { items, aired }) {
  const own = items.filter(item => item.lane === lane.id);
  const last = new Map(Object.entries(aired[lane.id] ?? {}));
  for (const item of own) last.set(item.key, item.video);
  return takingTurns(lane.shows, own.at(-1)?.key, show => {
    const episode = show.episodes[(show.episodes.findIndex(item => item.video === last.get(show.key)) + 1) % show.episodes.length];
    last.set(show.key, episode.video);
    return episode;
  });
}
/** The next unwatched episode after the last watched one. `reached` is shared, so a show in two lanes is not repeated. */
function whereUpTo(lane, { items, reached }) {
  const next = show => {
    const from = Math.max(show.episodes.findIndex(item => item.video === reached.get(show.key)), show.episodes.findLastIndex(item => item.watched));
    const episode = show.episodes.slice(from + 1).find(item => !item.watched);
    if (episode) reached.set(show.key, episode.video);
    return episode;
  };
  const turns = takingTurns(lane.shows, items.filter(item => item.lane === lane.id).at(-1)?.key, next);
  // Once everything has been seen, play it again rather than going off air.
  let again;
  return () => again ? again() : turns() ?? (again = inOrder(lane, { items: [], aired: {} }))();
}

/**
 * Carry a schedule on until `until`. `reuse` holds programmes that were already planned:
 * they keep their order and only their times are worked out again. New ids come after `lastId`.
 */
export function fillSchedule({ items: kept, aired }, { lanes, timeZone, salt, now, until, reuse = [], gaps = true, lastId = 0 }) {
  const items = [...kept], known = [...kept, ...reuse];
  const context = { salt, items: known, aired, reached: new Map(known.filter(item => end(item) > now).map(item => [item.key, item.video])) };
  const pickers = new Map(lanes.map(({ shows, ...lane }) => {
    const usable = { ...lane, shows: shows.filter(show => show.episodes.length) };
    const pick = !usable.shows.length ? () => null : { shuffle, inOrder, upTo: whereUpTo }[lane.order](usable, context);
    const planned = reuse.filter(item => item.lane === lane.id);
    return [lane.id, (gap, at) => {
      const index = planned.findIndex(item => item.at === at);
      if (index >= 0) return planned.splice(index, 1)[0];
      return pick(gap);
    }];
  }));
  let nextId = Math.max(lastId, ...known.map(item => item.id)) + 1;
  // Nothing is on when the schedule ran out while nobody was looking.
  const last = items.length && end(items.at(-1)) >= now ? items.at(-1) : undefined;
  let cursor = last ? end(last) : now;
  const add = (lane, programme, slot = {}) => {
    const { watched: _watched, ...rest } = programme;
    items.push({ ...rest, id: programme.id ?? nextId++, lane, start: cursor, ...slot });
    cursor += programme.seconds;
  };
  const playSlot = (slot, at, count) => {
    for (let left = count - 1; left >= 0; left--) {
      const programme = pickers.get(slot.id)(Infinity, at);
      if (programme) add(slot.id, programme, { at, left });
    }
  };
  const slots = lanes.filter(lane => lane.days);
  const unfinished = last?.left > 0 && slots.find(slot => slot.id === last.lane);
  if (unfinished) playSlot(unfinished, last.at, last.left);
  // A slot that fell due during the last programme still plays, only late. When that programme is itself a late slot, so do those queued behind it.
  const from = last ? last.at ?? last.start + 1 : now;
  const due = slotTimes(slots, timeZone, from, until).filter(({ slot, at }) => !kept.some(item => item.lane === slot.id && item.at === at));
  while (cursor < until && items.length < MAX_ITEMS) {
    if (due.length && due[0].at <= cursor + EARLY) { const { slot, at } = due.shift(); playSlot(slot, at, slot.count); continue; }
    const programme = pickers.get('main')(due.length ? due[0].at - cursor : Infinity);
    if (programme) add('main', programme);
    else if (due.length && gaps) cursor = due[0].at;
    else break;
  }
  return { items, aired };
}

/** Forget programmes that ended before an instant, but not how far each show had got. */
export function pruneSchedule({ items, aired }, before) {
  const next = structuredClone(aired);
  for (const item of items) if (end(item) <= before) (next[item.lane] ??= {})[item.key] = item.video;
  return { items: items.filter(item => end(item) > before), aired: next };
}

export const shiftSchedule = ({ items, aired }, by) => ({ items: items.map(item => ({ ...item, start: item.start + by })), aired });

/** Keep what has been on and what is on now; everything later is open again. */
export const keepUntilNow = ({ items, aired }, now) => ({ items: items.filter(item => item.start <= now), aired });

/** Real lengths replace estimates. Later programmes move up or back, in the same order. */
export function retime(schedule, lengths, { slots, timeZone, now }) {
  const real = item => lengths.get(`${item.key}|${item.video ?? ''}`) ?? item.seconds;
  if (!schedule.items.some(item => end(item) > now && real(item) !== item.seconds)) return schedule;
  const until = end(schedule.items.at(-1)) - 1;
  const items = schedule.items.filter(item => item.start <= now).map(item => end(item) > now ? { ...item, seconds: Math.max(real(item), now - item.start) } : item);
  const later = schedule.items.filter(item => item.start > now).map(item => ({ ...item, seconds: real(item) }));
  return fillSchedule({ items, aired: schedule.aired }, {
    lanes: [{ id: 'main', order: 'shuffle', shows: [] }, ...slots.map(slot => ({ ...slot, shows: [] }))], timeZone, salt: '', now, until, reuse: later, gaps: false,
  });
}
