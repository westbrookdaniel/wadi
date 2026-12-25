// Fills mixes for one viewer: finds the titles, answers the page that makes one, and brings new ones in each week.
import { z } from 'zod';
import { ADULT, chooseTitles, fitsMix, keyOf, mixSchema, renewTitles, titleSchema, toTitle } from './mix.js';
import { MIX_TITLES } from '../shared/mix.js';
import { viewerDay } from './picks.js';
import { availableTitles, mergeTitles, resembles, titleKeys } from './ranking.js';
import { normalizeGenres } from './title-facts.js';
import { mixCatalogs } from './mix-catalogs.js';

const WEEK = 7 * 86400000;
const isMix = source => Boolean(source.mix);
const content = source => source && JSON.stringify([source.mix, source.titles]);

export function addMixRoutes(app, { db, titles, userAddons, clock = Date.now, budgetMs = 12000 }) {
  const savedFacts = async (user, ids) => new Map((await db.all('SELECT media_type,media_id,facts_json,attempted_at FROM title_facts WHERE user_id=? AND media_id=ANY(?::text[])', user.id, ids))
    .map(row => [`${row.media_type}:${row.media_id}`, { facts: row.facts_json && JSON.parse(row.facts_json), at: Date.parse(row.attempted_at) }]));

  /** Facts about titles named or found by name. What is saved comes free; the rest are looked up, a few per call. */
  async function learn(user, wanted, tells, { deadline, budget, factsOnly }) {
    const saved = await savedFacts(user, wanted.map(item => item.id)), missing = wanted.filter(item => { const row = saved.get(keyOf(item)); return !(row?.facts && tells(row.facts)) && !(clock() - row?.at < 86400000); });
    const found = new Map([...saved].map(([key, row]) => [key, row.facts]));
    const addons = missing.length && budget.lookups > 0 ? await userAddons({ user }) : [];
    let done = 0;
    while (done < missing.length && budget.lookups > 0 && Date.now() < deadline) {
      const batch = missing.slice(done, done + Math.min(2, budget.lookups)); done += batch.length; budget.lookups -= batch.length;
      await Promise.all(batch.map(async item => { const facts = await titles.lookup(user, addons, item.type, item.id, { deadline, factsOnly }); if (facts) found.set(keyOf(item), facts); }));
    }
    return { facts: wanted.flatMap(item => found.get(keyOf(item)) ?? []), pending: missing.length - done };
  }

  /** What there is to choose from, and what to leave out for this viewer. */
  async function offer(user, mix, day, limits) {
    const named = await learn(user, mix.include.filter(rule => rule.kind === 'like'), facts => facts.genres?.length && facts.country, limits);
    const fits = candidates => availableTitles({ candidates: mergeTitles(candidates).filter(item => fitsMix(mix, item.facts)), exclude: new Set([...mix.removed, ...mix.past]), day }).length;
    const { candidates, found, pending, failed } = await titles.gather(user, mix, { like: named.facts, count: fits, ...limits });
    // A search for a person finds titles without saying who is in them.
    const theirs = mix.include.some(rule => rule.kind === 'person') && !pending ? await learn(user, found, facts => facts.cast?.length || facts.directors?.length, limits) : { facts: [], pending: 0 };
    const all = [...candidates, ...theirs.facts.map((facts, position) => ({ facts, position, size: 40, rated: true }))];
    const { signals } = await titles.history(user, { day, offered: all, deadline: limits.deadline, lookups: 0 });
    const out = await db.all(`SELECT media_type AS type,media_id AS id FROM pick_dismissals WHERE profile_id=?${mix.seen === 'leaveOut' ? " UNION SELECT media_type,media_id FROM watch_states WHERE user_id=? AND profile_id=? AND media_type='movie' AND watched=1" : ''}`,
      user.profile_id, ...mix.seen === 'leaveOut' ? [user.id, user.profile_id] : []);
    const exclude = new Set(out.map(keyOf));
    // The same titles under the ids of other addons.
    for (const { facts } of signals) if (exclude.has(keyOf(facts))) for (const key of titleKeys(facts)) exclude.add(key);
    return { candidates: all, history: signals, like: named.facts, exclude, seed: user.profile_id, day, pending: pending + named.pending + theirs.pending, failed };
  }
  async function resolve(user, mix, keep, day, limits) {
    const { pending, failed, ...offered } = await offer(user, mix, day, limits);
    const pinned = mix.pinned.filter(title => !keep.some(item => keyOf(item) === keyOf(title)));
    return { ...chooseTitles({ ...offered, mix, keep: [...pinned, ...keep].slice(0, MIX_TITLES) }), pending, failed };
  }

  /** Before a channel is saved or previewed: work out mixes that came without titles, and note when each last changed. */
  async function settle(user, config, before, limits) {
    let pending = 0;
    const sources = [];
    for (const source of config.sources) {
      if (!isMix(source)) { sources.push(source); continue; }
      const same = before?.sources.find(item => item.list === source.list), now = new Date(clock()).toISOString();
      if (source.titles) { sources.push({ ...source, at: content(same) === content(source) ? same.at : now }); continue; }
      const found = await resolve(user, source.mix, [], viewerDay(undefined, clock()), limits), { at: _at, ...rest } = source;
      pending += found.pending;
      sources.push({ ...rest, titles: found.titles, ...found.pending || found.failed ? {} : { at: now } });
    }
    return { config: { ...config, sources }, pending };
  }
  /** Weekly, and until a mix has all it should. Costs nothing in between. Pages already read are used again next time, so a long look goes on where it stopped. */
  async function renew(user, channel, day, limits) {
    const due = source => isMix(source) && (!source.at || source.mix.fresh && clock() - Date.parse(source.at) >= WEEK);
    if (!channel.config.sources.some(due)) return { channel, pending: 0 };
    let pending = 0, changed = false;
    const sources = [];
    for (const source of channel.config.sources) {
      if (!due(source)) { sources.push(source); continue; }
      const { pending: more, failed, ...offered } = await offer(user, source.mix, day, limits);
      pending += more;
      if (more || failed) { sources.push(source); continue; }
      changed = true;
      const next = source.at ? renewTitles({ ...offered, mix: source.mix, titles: source.titles ?? [] }) : { titles: chooseTitles({ ...offered, mix: source.mix, keep: source.mix.pinned }).titles };
      sources.push({ ...source, ...next, at: new Date(clock()).toISOString() });
    }
    if (!changed) return { channel, pending };
    const config = { ...channel.config, sources }, json = JSON.stringify(config);
    // Someone who saved the channel meanwhile knows better.
    const saved = await db.get('UPDATE channels SET config_json=? WHERE id=? AND config_json=? RETURNING id', json, channel.id, channel.config_json);
    return { channel: saved ? { ...channel, config, config_json: json } : channel, pending };
  }

  app.post('/api/channels/mix', async (req, res) => {
    const { mix, keep, day } = z.object({ mix: mixSchema, keep: z.array(titleSchema).max(MIX_TITLES).default([]), day: z.unknown().optional() }).parse(req.body);
    // Someone is waiting, and may press Try again.
    res.json(await resolve(req.user, mix, keep, viewerDay(day, clock()), { deadline: Date.now() + budgetMs, budget: { lookups: 6 }, retryMs: 10000 }));
  });
  // A title's page asks these once someone looks at that part of it. Both are mixes with a single rule.
  const LIKE_IT = 14, WITH_THEM = 36, pageLimits = lookups => ({ deadline: Date.now() + 6000, budget: { lookups }, factsOnly: true });
  /** What to watch after this: one lookup if nothing is known about it, and up to four catalog pages. */
  app.get('/api/titles/:type/:id/similar', async (req, res) => {
    const named = titleSchema.pick({ type: true, id: true }).parse(req.params), limits = pageLimits(5);
    const { facts: [title] } = await learn(req.user, [named], facts => facts.genres?.length, limits);
    if (limits.budget.lookups < 5) await titles.forgetFacts(req.user);
    if (!title?.genres?.length) return res.json({ items: [] });
    const mix = { ...mixSchema.parse({}), include: [{ kind: 'like', ...named, name: title.name }] };
    const { candidates, exclude, ...offered } = await offer(req.user, mix, viewerDay(req.query.day, clock()), limits);
    for (const key of titleKeys({ ...title, ...named })) exclude.add(key);
    res.json({ items: chooseTitles({ ...offered, mix, exclude, candidates: candidates.filter(({ facts }) => resembles(facts, title)), limit: LIKE_IT }).titles });
  });
  /** What someone is in, newest first and seen or not. Looks up at most eight of the titles a search for the name finds; `pending` says to ask again for the rest. */
  app.get('/api/people/:name/titles', async (req, res) => {
    const day = viewerDay(req.query.day, clock()), mix = mixSchema.parse({ include: [{ kind: 'person', value: req.params.name }], seen: 'include' }), limits = pageLimits(8);
    const { candidates, exclude, pending, failed } = await offer(req.user, mix, day, { ...limits, retryMs: 10000, searchOnly: true });
    if (limits.budget.lookups < 8) await titles.forgetFacts(req.user);
    // No rating is no reason to leave something out here.
    const theirs = availableTitles({ candidates: candidates.filter(({ facts }) => fitsMix(mix, facts)).map(item => ({ ...item, rated: false })), exclude, day });
    res.json({ items: theirs.sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.name.localeCompare(b.name)).slice(0, WITH_THEM).map(toTitle), pending, failed });
  });
  /** The words a rule can be made of, from what is already known about this account's titles. */
  app.get('/api/channels/words', async (req, res) => {
    const addons = await userAddons(req), pages = [...(await titles.known(req.user, addons)).values()].flatMap(page => page.items);
    // Facts are shared by the account. What another profile watched or saved is not this one's to see.
    const { id: user, profile_id: profile } = req.user, own = table => `EXISTS (SELECT 1 FROM ${table} o WHERE o.user_id=? AND o.profile_id=? AND o.media_type=f.media_type AND o.media_id=f.media_id)`;
    const learned = (await db.all(`SELECT facts_json FROM title_facts f WHERE user_id=? AND facts_json IS NOT NULL AND (${own('watch_states')} OR ${own('list_items')}) ORDER BY attempted_at DESC LIMIT 400`, user, user, profile, user, profile)).map(row => JSON.parse(row.facts_json));
    const all = [...new Map([...pages, ...learned].filter(facts => !facts.genres?.some(genre => ADULT.test(genre))).map(facts => [keyOf(facts), facts])).values()], day = viewerDay(undefined, clock());
    const common = (read, most) => { const uses = new Map(); for (const facts of all) for (const name of read(facts)) uses.set(name, (uses.get(name) ?? 0) + 1); return [...uses].sort((a, b) => b[1] - a[1]).slice(0, most).map(([name]) => name); };
    const offeredGenres = mixCatalogs(addons).flatMap(catalog => normalizeGenres(catalog.options.filter(option => !/\d/.test(option))));
    res.json({
      genres: [...new Set([...common(facts => facts.genres ?? [], 80), ...offeredGenres])].filter(genre => /\p{L}{2}/u.test(genre) && genre.length <= 40).slice(0, 200),
      countries: common(facts => facts.country ? [facts.country] : [], 80), people: common(facts => [...facts.directors ?? [], ...facts.cast ?? []], 3000),
      titles: all.filter(facts => !(facts.released > day)).slice(0, 2000).map(({ type, id, name, releaseInfo }) => ({ type, id, name, releaseInfo })),
    });
  });
  return { settle, renew };
}
