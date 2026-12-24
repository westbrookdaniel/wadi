import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { channelTitles, inSeasons } from './channel-titles.js';
import { madeForYou } from './made-for-you.js';
import { keyOf, mixSchema, mixSourceSchema, readyMix, titleSchema, toTitle } from './mix.js';
import { addMixRoutes } from './mixes.js';
import { mixName } from '../shared/mix.js';
import { viewerDay } from './picks.js';
import { titleKeys } from './ranking.js';
import { readyChannels } from './ready-channels.js';
import { fillSchedule, keepUntilNow, pruneSchedule, retime, shiftSchedule } from './schedule.js';

const HOUR = 3600, DAY = 24 * HOUR;
export const MAX_CHANNELS = 30;
const MAX_TITLES = 50, MAX_MIXES = 4;
/** How far ahead to plan, topped up a day before that is used up. A channel that waits is saved every few seconds while it plays, and its time only passes then. */
const aheadOf = config => config.mode === 'waits' ? 2 * DAY : 7 * DAY;
export const channelColours = ['amber', 'green', 'blue', 'coral', 'violet', 'pink', 'teal'];
const FOR_YOU = 'for-you';
/** Ready channels beside For You. */
const READY = 3;
/** When the catalogs cannot fill them, how long until they are asked again. For You's `updated_at` says when that was. */
const LOOK_AGAIN = 10 * 60000, NOT_LOOKED = new Date(0).toISOString();

const text = max => z.string().trim().min(1).max(max);
const sourceSchema = z.union([
  // A mix that is not in order is refused, never quietly taken for an empty list.
  z.object({ list: text(512), name: text(200), mix: z.undefined().optional() }),
  titleSchema.extend({ seasons: z.array(z.number().int().min(0).max(999)).max(100).optional() }),
]);
const orderSchema = z.enum(['shuffle', 'inOrder', 'upTo']);
export const channelConfigSchema = z.object({
  sources: z.array(z.union([mixSourceSchema, sourceSchema])).min(1).max(MAX_TITLES).refine(sources => sources.filter(source => source.mix).length <= MAX_MIXES, `A channel can have up to ${MAX_MIXES} mixes`),
  order: orderSchema.default('shuffle'),
  mode: z.enum(['going', 'waits']).default('going'),
  timeZone: z.string().max(64).refine(value => { try { return Boolean(new Intl.DateTimeFormat('en', { timeZone: value })); } catch { return false; } }, 'Unknown time zone').default('UTC'),
  slots: z.array(z.object({
    id: text(64).refine(value => value !== 'main'), sources: z.array(sourceSchema).min(1).max(10), days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), count: z.number().int().min(1).max(12), order: orderSchema,
  })).max(20).refine(slots => new Set(slots.map(slot => slot.id)).size === slots.length).default([]),
});
const channelSchema = channelConfigSchema.extend({ name: text(40), number: z.number().int().min(1).max(999), colour: z.enum(channelColours), seed: text(64).optional() });
const configOf = value => { const { sources, order, mode, timeZone, slots } = value; return { sources, order, mode, timeZone, slots }; };
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

/**
 * The titles of a channel's sources, `most` of them. Four mixes hold more than that between them, so with a mix
 * among them each source gives the same number. Without one the first come first, as always.
 */
export function shareOut(groups, most, evenly) {
  const all = new Map(groups.flat().map(title => [keyOf(title), title]));
  if (!evenly || all.size <= most) return [...all.values()].slice(0, most);
  const chosen = new Set();
  for (let place = 0; chosen.size < most; place++) for (const group of groups) if (group[place] && chosen.size < most) chosen.add(keyOf(group[place]));
  return [...all].flatMap(([key, title]) => chosen.has(key) ? [title] : []);
}

export function addChannelRoutes(app, { db, titles, picks, userAddons, clock = Date.now, budgetMs = 12000 }) {
  const library = channelTitles({ db, titles, userAddons, clock });
  const mixes = addMixRoutes(app, { db, titles, userAddons, clock, budgetMs });
  const seconds = () => Math.floor(clock() / 1000);
  const lastItem = record => record.schedule.items.at(-1);
  // A channel that waits has its own clock, stopped at the point where the viewer left it.
  const clockOf = record => record.hold && record.schedule.items.length ? record.schedule.items[0].start + record.hold.position : seconds();
  const endOf = record => { const last = lastItem(record); return last ? last.start + last.seconds : 0; };

  // --- Saved channels ---------------------------------------------------------------------
  /** Whether this profile wants ready channels, and a mark that changes when it finishes an episode. */
  const viewer = async user => {
    const row = await db.get(`SELECT (SELECT browse_layout_json FROM user_settings WHERE user_id=? AND profile_id=?) AS layout,
      (SELECT count(*)||' '||max(updated_at) FROM watch_states WHERE user_id=? AND profile_id=? AND watched=1) AS progress`, user.id, user.profile_id, user.id, user.profile_id);
    return { ready: madeForYou(row.layout).channels, progress: row.progress };
  };
  const parse = row => ({ ...row, config: JSON.parse(row.config_json), record: row.schedule_json ? JSON.parse(row.schedule_json) : null });
  const all = async (user, ready) => (await db.all(`SELECT c.*,s.schedule_json,s.revision FROM channels c LEFT JOIN channel_schedules s ON s.channel_id=c.id WHERE c.profile_id=? AND c.user_id=? ${ready ? '' : "AND c.kind='own'"} ORDER BY c.number`, user.profile_id, user.id)).map(parse);
  const own = async (user, id) => { const row = await db.get('SELECT c.*,s.schedule_json,s.revision FROM channels c LEFT JOIN channel_schedules s ON s.channel_id=c.id WHERE c.id=? AND c.profile_id=? AND c.user_id=?', id, user.profile_id, user.id); return row ? parse(row) : fail(404, 'Channel not found'); };
  /** Save unless someone else saved first. Returns what is saved now either way. */
  async function saveRecord(user, channel, record) {
    const json = JSON.stringify(record);
    const saved = channel.revision
      ? await db.get('UPDATE channel_schedules SET schedule_json=?,revision=revision+1 WHERE channel_id=? AND revision=? RETURNING revision', json, channel.id, channel.revision)
      : await db.get('INSERT INTO channel_schedules(channel_id,schedule_json) SELECT id,? FROM channels WHERE id=? ON CONFLICT(channel_id) DO NOTHING RETURNING revision', json, channel.id);
    return saved ? { ...channel, record, revision: saved.revision } : own(user, channel.id);
  }
  const freeNumber = (taken, from = 1) => { let number = from; while (taken.has(number)) number++; return number; };

  // --- Building ---------------------------------------------------------------------------
  /** Watchlists stand for whatever is on them today. A long one plays what was added last. */
  async function listTitles(user, sources) {
    const ids = [...new Set(sources.flatMap(source => !source.mix && source.list || []))];
    const rows = ids.length ? await db.all(`SELECT * FROM (SELECT *,row_number() OVER (PARTITION BY list_id ORDER BY added DESC,id) AS place FROM (
      SELECT DISTINCT ON (list_id,media_type,media_id) list_id,media_type AS type,media_id AS id,title AS name,poster,release_info AS "releaseInfo",created_at AS added
      FROM list_items WHERE list_id=ANY(?::text[]) AND user_id=? AND profile_id=? AND media_type IN ('movie','series') ORDER BY list_id,media_type,media_id,created_at DESC) titles) placed
      WHERE place<=? ORDER BY place`, ids, user.id, user.profile_id, MAX_TITLES) : [];
    return Map.groupBy(rows.map(({ type, id, name, poster, releaseInfo, list_id }) => ({ list_id, type, id, name, poster: poster ?? undefined, releaseInfo: releaseInfo ?? undefined })), row => row.list_id);
  }
  async function lanesOf(user, config, limits) {
    // Time slots need a clock that keeps going.
    const planned = [{ id: 'main', order: config.order, sources: config.sources }, ...config.mode === 'going' ? config.slots : []];
    const lists = await listTitles(user, planned.flatMap(lane => lane.sources));
    const lanes = planned.map(lane => ({ ...lane, titles: shareOut(lane.sources.map(source => source.mix ? source.titles ?? [] : source.list ? lists.get(source.list) ?? [] : [source]), MAX_TITLES, lane.sources.some(source => source.mix)) }));
    const { titles: resolved, pending } = await library.resolve(user, lanes.flatMap(lane => lane.titles), limits);
    return { resolved, pending, lanes: lanes.map(({ titles: sources, sources: _sources, ...lane }) => ({ ...lane, shows: sources.flatMap(source => {
      const title = inSeasons(resolved.get(`${source.type}:${source.id}`), source.seasons);
      return title?.episodes.length ? [{ key: title.key, episodes: title.episodes }] : [];
    }) })) };
  }
  const watchedMark = lanes => digest(lanes.flatMap(lane => lane.shows.map(show => [show.key, show.episodes.filter(item => item.watched).map(item => item.video)])));
  const describe = (schedule, before, resolved) => {
    const names = {};
    for (const { key } of schedule.items) names[key] ??= resolved.has(key) ? (({ type, id, name, poster, background, releaseInfo, description }) => ({ type, id, name, poster, background, releaseInfo, description }))(resolved.get(key)) : before?.[key];
    return names;
  };
  const followsProgress = config => config.order === 'upTo' || config.slots.some(slot => slot.order === 'upTo');

  /** What is on stays on. Everything after it is planned afresh. */
  function plan(record, config, lanes, salt) {
    const now = record ? clockOf(record) : seconds();
    let schedule = record ? keepUntilNow(record.schedule, now) : { items: [], aired: {} };
    let hold = config.mode === 'waits' ? record?.hold ?? { position: Math.max(0, now - (schedule.items.at(-1)?.start ?? now)) } : null;
    if (config.mode === 'waits' && !record?.hold) schedule = { ...schedule, items: schedule.items.slice(-1) };
    let from = now;
    if (config.mode === 'going' && record?.hold) { from = seconds(); schedule = shiftSchedule(schedule, from - now); }
    // An id that was planned and dropped is not used again: someone may still be watching it.
    schedule = fillSchedule(schedule, { lanes, timeZone: config.timeZone, salt, now: from, until: from + aheadOf(config), lastId: record?.schedule.items.at(-1)?.id });
    if (!schedule.items.length) hold = null;
    return { schedule, hold };
  }
  const today = config => new Intl.DateTimeFormat('en-CA', { timeZone: config.timeZone }).format(clock());

  /** Bring one channel up to date. Costs nothing when there is nothing to do. */
  async function maintain(user, channel, limits, { force = false } = {}) {
    const { config } = channel;
    let record = channel.record;
    const built = digest(config), day = today(config);
    const now = record ? clockOf(record) : seconds();
    const idle = record && !force && record.built === built && !record.pending && endOf(record) >= now + aheadOf(config) - DAY && record.schedule.items.length
      && (record.hold || record.schedule.items[0].start > now - 2 * DAY) && !(followsProgress(config) && record.day !== day) && !(config.order === 'upTo' && record.progress !== limits.progress);
    if (idle) return { channel, pending: 0 };
    const { lanes, resolved, pending } = await lanesOf(user, config, limits);
    const mark = watchedMark(lanes), salt = force || !record ? randomUUID() : record.salt;
    const fresh = !record || force || record.built !== built || record.pending && pending < record.pending || !record.schedule.items.length || followsProgress(config) && (record.mark !== mark || record.day !== day);
    let next;
    if (fresh) next = plan(record, config, lanes, salt);
    else {
      const schedule = record.hold ? record.schedule : pruneSchedule(record.schedule, now - DAY);
      next = { hold: record.hold, schedule: endOf(record) < now + aheadOf(config) - DAY ? fillSchedule(schedule, { lanes, timeZone: config.timeZone, salt: `${salt}:${endOf(record)}`, now, until: now + aheadOf(config) }) : schedule };
    }
    // A waiting channel that follows progress moves on when its programme was finished elsewhere.
    if (next.hold && config.order === 'upTo') {
      const watched = new Set(lanes[0].shows.flatMap(show => show.episodes.filter(item => item.watched).map(item => `${show.key}|${item.video}`)));
      while (next.schedule.items.length > 1 && watched.has(`${next.schedule.items[0].key}|${next.schedule.items[0].video}`)) next = advance(next);
    }
    if (config.mode === 'going') next.schedule = pruneSchedule(next.schedule, seconds() - DAY);
    record = { ...next, names: describe(next.schedule, record?.names, resolved), built, mark, day, salt, pending, progress: limits.progress };
    return { channel: await saveRecord(user, channel, record), pending };
  }
  const advance = ({ schedule, hold, ...rest }) => ({ ...rest, schedule: schedule.items.length > 1 ? pruneSchedule(schedule, schedule.items[1].start) : schedule, hold: hold && { position: 0 } });

  // --- For You ----------------------------------------------------------------------------
  /** Next in shows already under way, in between today's picks. Waits for the viewer, so it starts when they do. */
  async function maintainForYou(user, channel, day, picked, limits, { skip = false } = {}) {
    let record = channel.record;
    const current = record?.schedule.items[0], begun = record?.hold?.position > 0;
    const skipped = record?.day === day ? [...record.skipped ?? []] : [];
    if (skip && current) skipped.push(current.key);
    const shows = await db.all(`SELECT media_id AS id,max(updated_at) FILTER (WHERE watched=1) AS at,sum(watched)::int AS n,max(dismissed_at) FILTER (WHERE watched=0) AS removed
      FROM watch_states WHERE user_id=? AND profile_id=? AND media_type='series' GROUP BY media_id HAVING sum(watched)>0 ORDER BY max(updated_at) FILTER (WHERE watched=1) DESC,media_id`, user.id, user.profile_id);
    const mark = digest([picked.map(pick => titleKeys(pick.facts)[0]), shows]);
    if (record && !skip && record.mark === mark && record.day === day && !record.pending && record.schedule.items.length > 1) return { channel, pending: 0 };
    // A show taken out of Continue Watching stays out until another episode is seen.
    const recent = new Date(clock() - 60 * DAY * 1000).toISOString();
    const underWay = shows.filter(show => show.at > recent && !(show.removed > show.at)).slice(0, 3).map(show => ({ type: 'series', id: show.id }));
    const offered = picked.slice(0, 10).map(({ facts }) => ({ type: facts.type, id: facts.id, name: facts.name, poster: facts.poster, background: facts.background, releaseInfo: facts.releaseInfo, runtime: facts.runtime }));
    const { titles: resolved, pending } = await library.resolve(user, [...underWay, ...offered], limits);
    const nextUp = underWay.flatMap(({ id }) => {
      const title = inSeasons(resolved.get(`series:${id}`)), from = title?.episodes.findLastIndex(item => item.watched) ?? -1;
      const episode = title?.episodes.slice(from + 1).find(item => !item.watched);
      // Half-seen episodes belong to Continue Watching.
      return title?.name && episode && !episode.started ? [{ key: title.key, ...episode, reason: 'Next in a show you’re watching' }] : [];
    });
    const fresh = picked.slice(0, 10).flatMap(({ facts, reason }) => {
      const title = inSeasons(resolved.get(`${facts.type}:${facts.id}`)), episode = title?.episodes.find(item => !item.watched);
      return episode ? [{ key: title.key, ...episode, reason: reason?.text }] : [];
    });
    const programmes = [];
    while (nextUp.length || fresh.length) programmes.push(...nextUp.splice(0, 1), ...fresh.splice(0, 2));
    const same = item => item && !skip && programmes.some(other => other.key === item.key && other.video === item.video);
    // What is on does not change under the viewer, unless they asked or have finished it.
    const keep = current && !skip && (begun || record.day === day) && (begun || same(current)) ? current : null;
    let rest = programmes.filter(item => item.key !== keep?.key && !skipped.includes(item.key));
    if (!keep && !rest.length) { rest = programmes.filter(item => item.key !== current?.key || programmes.length === 1); skipped.length = 0; }
    const items = [], start = seconds();
    for (const { watched: _watched, started: _started, ...item } of [...keep ? [keep] : [], ...rest]) items.push({ ...item, id: items.length ? items.at(-1).id + 1 : keep?.id ?? (current?.id ?? 0) + 1, lane: 'main', start: items.length ? items.at(-1).start + items.at(-1).seconds : start });
    const schedule = { items, aired: {} };
    record = { schedule, hold: { position: keep ? record.hold.position : 0 }, names: describe(schedule, record?.names, resolved), day, mark, skipped, pending, salt: '', built: '' };
    return { channel: await saveRecord(user, channel, record), pending };
  }

  /** Look at the ready channels again weekly, and make another at once when one was kept or deleted. Their numbers and the user's changes to them stay. */
  async function makeReady(user, day, limits) {
    const now = new Date(clock()).toISOString();
    const load = async (run, lock = '') => {
      const existing = await run.all(`SELECT id,kind,ready_key,number,colour,config_json,updated_at FROM channels WHERE profile_id=? ${lock}`, user.profile_id);
      const extras = existing.filter(row => row.kind === 'ready' && row.ready_key !== FOR_YOU);
      return { existing, extras, gaps: READY - extras.length, due: extras.some(row => clock() - Date.parse(row.updated_at) >= 7 * DAY * 1000) };
    };
    const insert = (run, taken, key, name, colour, sources, at) => {
      const number = freeNumber(taken); taken.add(number);
      return run.run("INSERT INTO channels(id,user_id,profile_id,kind,ready_key,number,name,colour,config_json,updated_at) VALUES(?,?,?,'ready',?,?,?,?,?,?) ON CONFLICT DO NOTHING", randomUUID(), user.id, user.profile_id, key, number, name, colour, JSON.stringify({ sources, order: 'shuffle', mode: key === FOR_YOU ? 'waits' : 'going', timeZone: 'UTC', slots: [] }), at);
    };
    const numbers = rows => new Set(rows.map(row => row.number));
    const { existing: before, gaps: open, due: old } = await load(db), forYou = before.find(row => row.ready_key === FOR_YOU);
    if (!forYou) await insert(db, numbers(before), FOR_YOU, 'For You', 'amber', [], NOT_LOOKED);
    else {
      if (!old && open <= 0) return;
      // The catalogs could not fill them a moment ago, and are the same ones.
      const addons = await db.get('SELECT max(updated_at) AS at FROM addons WHERE user_id=?', user.id);
      if (clock() - Date.parse(forYou.updated_at) < LOOK_AGAIN && !(addons.at > forYou.updated_at)) return;
    }
    const candidates = await titles.pool(user, limits.deadline);
    const { signals, seen } = await titles.history(user, { day, offered: candidates, deadline: limits.deadline, lookups: 0 });
    const exclude = new Set([...signals.filter(item => item.signal === 'dismissed').flatMap(item => titleKeys(item.facts)), ...[...seen].flatMap(([key, facts]) => key.startsWith('movie:') ? [key, ...facts ? titleKeys(facts) : []] : [])]);
    await db.transaction(async tx => {
      // One at a time per profile, from what is there now: asking the catalogs took a while, and a channel may have been kept or made meanwhile.
      if (!await tx.get('SELECT id FROM profiles WHERE id=? FOR UPDATE', user.profile_id)) return;
      const { existing, extras, gaps, due } = await load(tx, 'ORDER BY id FOR UPDATE'), wanted = due ? READY : gaps;
      if (wanted <= 0) return;
      // Filling a gap leaves the others exactly as they are. Weekly, every one is made again.
      const others = existing.filter(row => row.ready_key && row.ready_key !== FOR_YOU && !(due && row.kind === 'ready'));
      const made = readyChannels({ candidates, history: signals, exclude, seed: user.profile_id, day, count: wanted,
        keep: due ? extras.map(row => row.ready_key) : [], skip: others.map(row => row.ready_key),
        elsewhere: new Set(others.flatMap(row => JSON.parse(row.config_json).sources.flatMap(source => source.titles ?? (source.type ? [source] : [])).map(keyOf))) });
      const taken = numbers(existing), colours = existing.map(row => row.colour), uses = colour => colours.filter(item => item === colour).length;
      for (const { key, name, colour, titles: sources } of made) {
        const row = extras.find(item => item.ready_key === key);
        if (row) { await tx.run('UPDATE channels SET config_json=?,updated_at=? WHERE id=?', JSON.stringify({ ...JSON.parse(row.config_json), sources }), now, row.id); continue; }
        // Its own colour, or the least used one. Amber is For You's.
        const own = channelColours.slice(1).reduce((best, item) => uses(item) < uses(best) ? item : best, colour);
        colours.push(own);
        await insert(tx, taken, key, name, own, sources, now);
      }
      // One that can no longer be filled makes way for those that can.
      const over = extras.filter(row => !made.some(item => item.key === row.ready_key));
      if (due && candidates.length && over.length) await tx.run('DELETE FROM channels WHERE id=ANY(?::text[])', over.map(row => row.id));
      if (made.length < wanted) await tx.run('UPDATE channels SET updated_at=? WHERE profile_id=? AND ready_key=?', now, user.profile_id, FOR_YOU);
    });
  }

  // --- What the app sees ------------------------------------------------------------------
  function viewOf({ id, kind, ready_key: key, number, name, colour, config, record }, { behind = 3 * HOUR, ahead = 12 * HOUR } = {}) {
    const now = seconds(), shift = record?.hold && record.schedule.items.length ? now - clockOf(record) : 0;
    const items = (record?.schedule.items ?? []).filter(item => item.start + shift + item.seconds > now - behind && item.start + shift < now + ahead).map(item => {
      const { key: titleKey, seconds: length, start, video, at: _at, left: _left, lane, ...rest } = item, title = record.names[titleKey] ?? {};
      return { ...rest, ...(lane === 'main' ? {} : { slot: lane }), video: video ?? null, start: start + shift, end: start + shift + length, media: title };
    });
    return { id, kind, forYou: key === FOR_YOU && kind === 'ready', number, name, colour, mode: config.mode, order: config.order, position: record?.hold?.position ?? null, items, pending: record ? record.pending ?? 0 : null };
  }
  /** Marks the episodes this viewer has watched or begun, for apps that hide what the others show. */
  async function markSeen(user, views) {
    const episodes = views.flatMap(({ items }) => items.filter(item => item.video && item.media.id));
    const rows = episodes.length ? await db.all("SELECT media_id,video_id FROM watch_states WHERE user_id=? AND profile_id=? AND media_type='series' AND media_id=ANY(?::text[]) AND (watched=1 OR position_seconds>0)", user.id, user.profile_id, [...new Set(episodes.map(item => item.media.id))]) : [];
    const seen = new Set(rows.map(row => `${row.media_id}|${row.video_id}`));
    for (const item of episodes) {
      if ([item.video, ...item.also ?? []].some(video => seen.has(`${item.media.id}|${video}`))) item.seen = true;
      delete item.also;
    }
    return views;
  }
  const view = async (user, channel, span) => (await markSeen(user, [viewOf(channel, span)]))[0];
  const present = async (user, channels, ready, pending = 0) => ({ now: seconds(), ready, pending, channels: await markSeen(user, channels.map(channel => viewOf(channel))) });

  app.get('/api/channels', async (req, res) => {
    const { ready } = await viewer(req.user);
    res.json(await present(req.user, await all(req.user, ready), ready));
  });

  const running = new Map();
  async function refresh(user, day) {
    const { ready, progress } = await viewer(user);
    const limits = { deadline: Date.now() + budgetMs, budget: { lookups: 10 }, progress };
    let pending = 0, picked = [];
    if (ready) {
      await makeReady(user, day, limits);
      picked = (await picks.refresh(user, day)).items;
    }
    const channels = [];
    for (const saved of await all(user, ready)) {
      const { channel, pending: finding } = await mixes.renew(user, saved, day, limits);
      const result = channel.kind === 'ready' && channel.ready_key === FOR_YOU ? await maintainForYou(user, channel, day, picked, limits) : await maintain(user, channel, limits);
      channels.push(result.channel); pending += result.pending + finding;
    }
    return present(user, channels, ready, pending);
  }
  app.post('/api/channels/refresh', async (req, res) => {
    const day = viewerDay(req.body?.day, clock()), key = `${req.user.id} ${req.user.profile_id} ${day}`;
    if (!running.has(key)) {
      const run = refresh(req.user, day).finally(() => { if (running.get(key) === run) running.delete(key); });
      running.set(key, run);
    }
    res.json(await running.get(key));
  });
  /** One was kept or deleted: the next refresh looks for another, and does not join one that began before. */
  async function lookAgain(user) {
    await db.run('UPDATE channels SET updated_at=? WHERE profile_id=? AND ready_key=?', NOT_LOOKED, user.profile_id, FOR_YOU);
    for (const key of running.keys()) if (key.startsWith(`${user.id} ${user.profile_id} `)) running.delete(key);
  }

  /** The editor's Tonight list and week, for a channel that may not be saved yet. */
  app.post('/api/channels/preview', async (req, res) => {
    const { id, seed, ...input } = z.object({ id: text(64).optional(), seed: text(64) }).and(channelConfigSchema).parse(req.body), limits = { deadline: Date.now() + budgetMs, budget: { lookups: 10 } };
    const existing = id ? await own(req.user, id) : null, { config, pending: finding } = await mixes.settle(req.user, configOf(input), existing?.config, limits);
    const { lanes, resolved, pending } = await lanesOf(req.user, config, limits);
    const next = plan(existing?.record ?? null, config, lanes, seed);
    const channel = { config, record: { ...next, names: describe(next.schedule, null, resolved) } };
    const slots = config.mode === 'going' ? config.slots.map(slot => ({ id: slot.id, times: [...Map.groupBy(next.schedule.items.filter(item => item.lane === slot.id), item => item.at)].map(([at, items]) => ({ at, start: items[0].start, end: items.at(-1).start + items.at(-1).seconds, labels: items.map(item => item.label ?? channel.record.names[item.key]?.name) })) })) : [];
    res.json({ now: seconds(), pending: pending + finding, items: (await view(req.user, channel, { behind: 0, ahead: 8 * HOUR })).items, slots,
      titles: [...resolved.values()].map(({ key, seasons, episodes }) => ({ key, seasons, missing: !episodes.length })) });
  });

  const owned = async (run, user) => (await run.get("SELECT count(*)::int AS n FROM channels WHERE profile_id=? AND kind='own'", user.profile_id)).n;
  const checkRoom = async (run, user) => { if (await owned(run, user) >= MAX_CHANNELS) fail(400, `You can have up to ${MAX_CHANNELS} channels`); };
  /** Numbers are one to a channel. A ready channel that is switched off gives its number up, because nobody can see it there. */
  async function claimNumber(run, user, number, ready, id = '') {
    const channels = await run.all('SELECT id,kind,number FROM channels WHERE profile_id=? AND id<>?', user.profile_id, id), holder = channels.find(item => item.number === number);
    if (!holder) return;
    if (ready || holder.kind === 'own') fail(409, `Channel ${number} is taken`);
    await run.run('UPDATE channels SET number=? WHERE id=?', freeNumber(new Set(channels.map(item => item.number))), holder.id);
  }
  const details = async (user, channel) => ({ ...await view(user, channel), ...channel.config });
  app.get('/api/channels/:id', async (req, res) => res.json(await details(req.user, await own(req.user, req.params.id))));
  app.post('/api/channels', async (req, res) => {
    const { name, number, colour, seed, ...input } = channelSchema.parse(req.body), id = randomUUID(), { ready } = await viewer(req.user), limits = { deadline: Date.now() + budgetMs, budget: { lookups: 10 } };
    const { config } = await mixes.settle(req.user, configOf(input), null, limits);
    await db.transaction(async tx => {
      // One at a time per profile, so the limit holds.
      await tx.get('SELECT id FROM profiles WHERE id=? FOR UPDATE', req.user.profile_id);
      await checkRoom(tx, req.user);
      await claimNumber(tx, req.user, number, ready);
      await tx.run("INSERT INTO channels(id,user_id,profile_id,kind,number,name,colour,config_json,updated_at) VALUES(?,?,?,'own',?,?,?,?,?)", id, req.user.id, req.user.profile_id, number, name, colour, JSON.stringify(config), new Date(clock()).toISOString());
    });
    res.status(201).json(await details(req.user, await build(req.user, await own(req.user, id), seed, limits)));
  });
  async function build(user, channel, seed, limits = { deadline: Date.now() + budgetMs, budget: { lookups: 10 } }) {
    const { lanes, resolved, pending } = await lanesOf(user, channel.config, limits);
    const salt = seed ?? channel.record?.salt ?? randomUUID(), next = plan(channel.record, channel.config, lanes, salt);
    return saveRecord(user, channel, { ...next, names: describe(next.schedule, channel.record?.names, resolved), built: digest(channel.config), mark: watchedMark(lanes), day: today(channel.config), salt, pending });
  }
  const editable = channel => channel.kind === 'own' ? channel : fail(400, 'Keep this channel first to change it');
  app.put('/api/channels/:id', async (req, res) => {
    const { name, number, colour, seed, ...input } = channelSchema.parse(req.body), channel = editable(await own(req.user, req.params.id)), limits = { deadline: Date.now() + budgetMs, budget: { lookups: 10 } };
    const { config } = await mixes.settle(req.user, configOf(input), channel.config, limits);
    if (number !== channel.number) await claimNumber(db, req.user, number, (await viewer(req.user)).ready, channel.id);
    await db.run('UPDATE channels SET name=?,number=?,colour=?,config_json=?,updated_at=? WHERE id=?', name, number, colour, JSON.stringify(config), new Date(clock()).toISOString(), channel.id);
    const changed = digest(config) !== digest(channel.config) || seed && seed !== channel.record?.salt;
    const saved = { ...channel, name, number, colour, config };
    res.json(await details(req.user, changed ? await build(req.user, saved, seed, limits) : saved));
  });
  app.delete('/api/channels/:id', async (req, res) => {
    await db.run('DELETE FROM channels WHERE id=?', editable(await own(req.user, req.params.id)).id);
    await lookAgain(req.user);
    res.sendStatus(204);
  });
  app.post('/api/channels/:id/reshuffle', async (req, res) => {
    const channel = await own(req.user, req.params.id);
    if (channel.ready_key === FOR_YOU && channel.kind === 'ready') fail(400, 'Use Something else on this channel');
    res.json(await view(req.user, await build(req.user, channel, randomUUID())));
  });
  app.post('/api/channels/:id/something-else', async (req, res) => {
    const channel = await own(req.user, req.params.id), day = viewerDay(req.body?.day, clock());
    if (channel.ready_key !== FOR_YOU || channel.kind !== 'ready') fail(400, 'Only For You can swap its pick');
    const picked = (await picks.refresh(req.user, day)).items;
    res.json(await view(req.user, (await maintainForYou(req.user, channel, day, picked, { deadline: Date.now() + budgetMs, budget: { lookups: 6 } }, { skip: true })).channel));
  });
  /** A ready channel becomes the user's own. For You is copied, because it goes on changing. */
  app.post('/api/channels/:id/keep', async (req, res) => {
    const channel = await own(req.user, req.params.id);
    if (channel.kind === 'own') return res.json(await view(req.user, channel));
    await checkRoom(db, req.user);
    const now = new Date(clock()).toISOString();
    if (channel.ready_key !== FOR_YOU) {
      const zone = channelConfigSchema.shape.timeZone.catch('UTC').parse(req.body?.timeZone);
      // The rules that filled it come along, so it can be adjusted and goes on getting new titles.
      const mix = mixSchema.parse(readyMix(channel.ready_key)), sources = [{ list: `mix:${randomUUID()}`, name: mixName(mix), mix, titles: channel.config.sources.map(toTitle), at: now }];
      await db.run("UPDATE channels SET kind='own',config_json=?,updated_at=? WHERE id=?", JSON.stringify({ ...channel.config, sources, timeZone: zone }), now, channel.id);
      await lookAgain(req.user);
      return res.json(await view(req.user, await build(req.user, await own(req.user, channel.id))));
    }
    const names = channel.record?.names ?? {}, sources = [...new Set(channel.record?.schedule.items.map(item => item.key))].flatMap(key => names[key] ? [names[key]] : []);
    if (!sources.length) fail(400, 'There is nothing on this channel to keep yet');
    const id = randomUUID(), taken = new Set((await all(req.user, true)).map(item => item.number));
    await db.run("INSERT INTO channels(id,user_id,profile_id,kind,number,name,colour,config_json,updated_at) VALUES(?,?,?,'own',?,'My picks','teal',?,?)", id, req.user.id, req.user.profile_id, freeNumber(taken), JSON.stringify(configOf(channelConfigSchema.parse({ sources, order: 'upTo', mode: 'waits' }))), now);
    res.status(201).json(await view(req.user, await build(req.user, await own(req.user, id))));
  });

  /** Sent while a programme plays: its real length once known, and on waiting channels how far it got. Never touches watch history. */
  app.put('/api/channels/:id/playing', async (req, res) => {
    const { item: itemId, position, duration, ended } = z.object({ item: z.number().int(), position: z.number().nonnegative().max(200000), duration: z.number().positive().max(200000).optional(), ended: z.boolean().default(false) }).parse(req.body);
    const length = duration ? Math.round(duration) : 0;
    let measured = false;
    // The guide may be saving this channel too. Losing a position is nothing, but losing the end would play the programme again.
    for (let tries = 1; ; tries++) {
      const channel = await own(req.user, req.params.id), { record, config } = channel;
      const item = record?.schedule.items.find(entry => entry.id === itemId);
      if (!item) return res.json(await view(req.user, channel));
      let next = record;
      // A minute or two in place of an hour is a provider's notice, not the programme.
      if (length >= 60 && length <= 12 * HOUR && !(length < 300 && length < item.seconds / 4)) {
        const [type, ...id] = item.key.split(':');
        if (!measured) await db.run('INSERT INTO measured_lengths(user_id,media_type,media_id,video_id,seconds) VALUES(?,?,?,?,?) ON CONFLICT(user_id,media_type,media_id,video_id) DO UPDATE SET seconds=excluded.seconds', req.user.id, type, id.join(':'), item.video ?? '', length);
        measured = true;
        const lengths = new Map([[`${item.key}|${item.video ?? ''}`, length]]);
        next = { ...next, schedule: retime(next.schedule, lengths, { slots: config.mode === 'going' ? config.slots : [], timeZone: config.timeZone, now: clockOf(next) }) };
      }
      if (next.hold && next.schedule.items[0]?.id === itemId) next = ended ? advance(next) : { ...next, hold: { position: Math.min(Math.floor(position), Math.max(0, next.schedule.items[0].seconds - 1)) } };
      const saved = next === record ? channel : await saveRecord(req.user, channel, next);
      if (next === record || saved.record === next || tries === 3) return res.json(await view(req.user, saved));
    }
  });
}
