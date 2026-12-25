// Puts an account download back, a bounded part at a time. The browser reads the file; nothing it says is taken as
// given here. Every part can be sent again: nothing is added twice, and nothing newer in Wadi is changed.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { freeName, matchNamed, MAX_PROFILES } from '../shared/profiles.js';
import { topSources } from '../shared/top-of-home.js';
import { publicLink } from './addon-fetch.js';
import { channelColours, channelConfigSchema, MAX_CHANNELS } from './channels.js';
import { clearEpisodes } from './episodes.js';
import { date, identity, plain, seconds, text } from './import.js';

const VERSION = 1;
const id = text(512), kind = text(100);
const part = (item, most, more = {}) => z.object({ version: z.literal(VERSION), items: z.array(item).min(1).max(most), ...more });
/** Lists and addons of the file, by the ids they have here. */
const known = { lists: z.record(z.string(), id).default({}), addons: z.record(z.string(), id).default({}) };
const profilesInput = part(z.object({ id, name: text(40), avatar_key: z.unknown().optional(), theme_color: z.unknown().optional(), at: date }), 50);
const listsInput = part(z.object({ id, name: text(100), description: text(1000).nullable(), at: date, changed: date }), 500, { create: z.boolean() });
const itemsInput = part(z.object({ list: id, type: kind, id: identity, video: identity.nullable(), title: text(512), poster: z.unknown().optional(), year: text(100).nullable(), at: date }), 500);
const historyInput = part(z.object({ type: kind, id: identity, video: identity.nullable(), watched: z.boolean(), position: seconds, duration: seconds.min(1).nullable(), created: date, at: date, dismissed: date.nullable() }), 500);
const dismissalsInput = part(z.object({ type: z.enum(['movie', 'series']), id: identity, at: date }), 500);
const clearedInput = part(z.object({ show: identity, video: identity, at: date }), 500);
const openedInput = part(z.object({ at: date }), 1);
const channelsInput = part(z.object({ id, key: z.unknown().optional(), name: z.unknown().optional(), number: z.unknown().optional(), colour: z.unknown().optional(), config: z.unknown().optional(), aired: z.unknown().optional() }), MAX_CHANNELS, { ...known, taken: z.array(id).max(1000).default([]) });
const settingsInput = part(z.object({ layout: z.unknown().optional(), playback: z.unknown().optional(), automatic: z.unknown().optional(), subtitles: z.unknown().optional(), skip: z.boolean().nullable() }), 1, known);
const playerInput = part(z.object({ type: plain(512), id: plain(512), value: z.unknown().optional() }), 500);

// A made for you channel that was kept says what it was made of, so another like it is not made. For You is never kept itself.
const readyKey = z.string().regex(/^(?:films|short|genre:.{1,80})$/).nullable().catch(null);
/** How far each show had got, for each lane. */
const airedSchema = z.record(text(64), z.record(text(520), z.string().max(512))).refine(lanes => JSON.stringify(lanes).length <= 200_000).catch({});
const unique = (items, keyOf) => [...new Map(items.map(item => [JSON.stringify(keyOf(item)), item])).values()];
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

export function addRestoreRoutes(app, { db, admit, allowPrivate, schemas }) {
  const link = value => text(2048).safeParse(value).success && publicLink(value, allowPrivate) ? value : null;
  const accountRoute = (name, input, run) => app.post(`/api/restore/${name}`, async (req, res) => {
    await admit(req, res);
    if (req.body?.version !== VERSION) fail(400, 'That file is from another version of Wadi.');
    const body = input.parse(req.body);
    res.json(await db.transaction(tx => run(tx, body, req.user)) ?? { ok: true });
  });
  /** One restore at a time for a profile, and none into one that has just been deleted. */
  const route = (name, input, run) => accountRoute(name, input, async (tx, body, user) => {
    if (!await tx.get('SELECT id FROM profiles WHERE id=? AND user_id=? FOR UPDATE', user.profile_id, user.id)) fail(404, 'Profile not found');
    return run(tx, body, user);
  });
  const idsOf = async (run, sql, ...values) => new Set((await run.all(sql, ...values)).map(row => row.id));
  /** What an id of the file is here, or nothing when it is not this profile's own. */
  async function owned(run, user, { lists, addons }) {
    const ownLists = await idsOf(run, 'SELECT id FROM lists WHERE profile_id=? AND user_id=?', user.profile_id, user.id), ownAddons = await idsOf(run, 'SELECT id FROM addons WHERE user_id=?', user.id);
    const find = (map, own) => old => [old, Object.hasOwn(map, old) ? map[old] : null].find(value => own.has(value));
    return { list: find(lists, ownLists), addon: find(addons, ownAddons) };
  }

  /** Whether settings were ever saved here, so a restore would replace them. */
  app.get('/api/restore', async (req, res) => res.json({ settings: Boolean(await db.get('SELECT 1 FROM profiles p WHERE user_id=? AND (EXISTS (SELECT 1 FROM user_settings WHERE profile_id=p.id) OR EXISTS (SELECT 1 FROM player_settings WHERE profile_id=p.id)) LIMIT 1', req.user.id)) }));

  accountRoute('profiles', profilesInput, async (tx, { items }, user) => {
    await tx.get('SELECT id FROM users WHERE id=? FOR UPDATE', user.id);
    const here = await tx.all('SELECT id,name,created_at,updated_at FROM profiles WHERE user_id=? ORDER BY created_at', user.id), ids = matchNamed(items, here);
    // The profile every account starts with makes room while nobody has used it. Its picture was chosen at random, so only
    // its dates tell whether anyone has saved it since. Both are the database's own clock, read a moment apart.
    let blank = here.length === 1 && here[0].name === 'Main' && Date.parse(here[0].updated_at) - Date.parse(here[0].created_at) < 1000 && !ids.includes(here[0].id) && !(await tx.get(`SELECT 1 FROM profiles p WHERE id=? AND (EXISTS (SELECT 1 FROM watch_states WHERE profile_id=p.id) OR EXISTS (SELECT 1 FROM list_items WHERE profile_id=p.id)
      OR EXISTS (SELECT 1 FROM lists WHERE profile_id=p.id AND lower(name)<>'saved') OR EXISTS (SELECT 1 FROM channels WHERE profile_id=p.id AND kind='own') OR EXISTS (SELECT 1 FROM user_settings WHERE profile_id=p.id) OR EXISTS (SELECT 1 FROM player_settings WHERE profile_id=p.id)
      OR EXISTS (SELECT 1 FROM pick_dismissals WHERE profile_id=p.id) OR EXISTS (SELECT 1 FROM integration_grants WHERE profile_id=p.id))`, here[0].id)) ? here[0].id : null;
    const names = here.map(profile => profile.name);
    let count = here.length;
    for (const [index, item] of items.entries()) {
      if (ids[index] || !blank && count >= MAX_PROFILES) continue;
      const name = freeName(item.name, names), avatar = schemas.profile.shape.avatar_key.safeParse(item.avatar_key), colour = text(100).safeParse(item.theme_color);
      const look = [name, avatar.success && (avatar.data.startsWith('avatar-') || link(avatar.data)) ? avatar.data : 'avatar-1', colour.success ? colour.data : null, item.at];
      ids[index] = blank ?? randomUUID();
      if (blank) await tx.run('UPDATE profiles SET name=?,avatar_key=?,theme_color=?,created_at=?,updated_at=wadi_now() WHERE id=?', ...look, blank);
      else { await tx.run('INSERT INTO profiles(id,user_id,name,avatar_key,theme_color,created_at) VALUES(?,?,?,?,?,?)', ids[index], user.id, ...look); count++; }
      blank = null; names.push(name);
    }
    return { ids };
  });

  route('lists', listsInput, async (tx, { items, create }, user) => {
    // Saved is known by its name, however that is written.
    const named = list => list.name.toLowerCase() === 'saved' ? { ...list, name: 'Saved' } : list;
    const here = (await tx.all('SELECT id,name FROM lists WHERE user_id=? AND profile_id=?', user.id, user.profile_id)).map(named), wanted = items.map(named);
    const ids = matchNamed(wanted, here), names = here.map(list => list.name);
    if (create) for (const [index, item] of wanted.entries()) {
      if (ids[index]) continue;
      const name = freeName(item.name, names);
      names.push(name); ids[index] = randomUUID();
      await tx.run('INSERT INTO lists(id,user_id,profile_id,name,description,created_at,updated_at) VALUES(?,?,?,?,?,?,?)', ids[index], user.id, user.profile_id, name, item.description, item.at, item.changed);
    }
    return { ids };
  });

  route('items', itemsInput, async (tx, { items }, user) => {
    const { list } = await owned(tx, user, { lists: {}, addons: {} });
    if (!items.every(item => list(item.list))) fail(404, 'List not found');
    await tx.run(`INSERT INTO list_items(id,list_id,user_id,profile_id,media_type,media_id,video_id,title,poster,release_info,created_at)
      SELECT t.key,t.list,?,?,t.type,t.id,t.video,t.title,t.poster,t.year,t.at FROM json_to_recordset(?::json) AS t(key text,list text,type text,id text,video text,title text,poster text,year text,at text) ON CONFLICT DO NOTHING`,
      user.id, user.profile_id, JSON.stringify(items.map(item => ({ ...item, key: randomUUID(), poster: link(item.poster) }))));
  });

  // Whatever changed last is right, cleared places included.
  route('history', historyInput, async (tx, { items }, user) => {
    const rows = unique(items.toSorted((a, b) => a.at < b.at ? -1 : 1), item => [item.type, item.id, item.video]);
    await tx.run(`INSERT INTO watch_states AS w (id,user_id,profile_id,media_type,media_id,video_id,watched,position_seconds,duration_seconds,created_at,updated_at,dismissed_at)
      SELECT t.key,?,?,t.type,t.id,t.video,t.watched::int,t.position,t.duration,t.created,t.at,t.dismissed FROM json_to_recordset(?::json) AS t(key text,type text,id text,video text,watched boolean,position int,duration int,created text,at text,dismissed text)
      ON CONFLICT(user_id,profile_id,media_type,media_id,COALESCE(video_id,'')) DO UPDATE SET watched=excluded.watched,position_seconds=excluded.position_seconds,duration_seconds=COALESCE(excluded.duration_seconds,w.duration_seconds),updated_at=excluded.updated_at,
        dismissed_at=CASE WHEN w.dismissed_at>excluded.updated_at THEN w.dismissed_at ELSE excluded.dismissed_at END WHERE excluded.updated_at>w.updated_at`,
      user.id, user.profile_id, JSON.stringify(rows.map(row => ({ key: randomUUID(), ...row }))));
  });
  route('dismissals', dismissalsInput, (tx, { items }, user) => tx.run('INSERT INTO pick_dismissals(profile_id,media_type,media_id,created_at) SELECT ?,t.type,t.id,t.at FROM json_to_recordset(?::json) AS t(type text,id text,at text) ON CONFLICT DO NOTHING', user.profile_id, JSON.stringify(items)));
  // The bell's list. Nothing cleared here since comes back, and nothing seen since is new again.
  route('cleared', clearedInput, (tx, { items }, user) => clearEpisodes(tx, user.profile_id, items));
  route('opened', openedInput, (tx, { items: [{ at }] }, user) => tx.run('INSERT INTO new_episodes_opened AS n (profile_id,opened_at) VALUES(?,?) ON CONFLICT(profile_id) DO UPDATE SET opened_at=GREATEST(n.opened_at,excluded.opened_at)', user.profile_id, at));

  /** A channel as this profile can have it: its own lists only, and pictures from public addresses. */
  function channelOf(item, list) {
    const own = sources => Array.isArray(sources) ? sources.flatMap(source => source?.mix ? [{ ...source, list: `mix:${randomUUID()}` }] : typeof source?.list !== 'string' ? [source] : list(source.list) ? [{ ...source, list: list(source.list) }] : []) : sources;
    const config = typeof item.config === 'object' && item.config ? JSON.parse(JSON.stringify(item.config), (key, value) => ['poster', 'background'].includes(key) && !link(value) ? undefined : value) : {};
    const slots = Array.isArray(config.slots) ? config.slots.map(slot => ({ ...slot, sources: own(slot?.sources) })).filter(slot => slot.sources?.length) : undefined;
    const read = channelConfigSchema.safeParse({ ...config, sources: own(config.sources), slots }), name = text(40).safeParse(item.name);
    return read.success && name.success ? { name: name.data, config: read.data, colour: channelColours.includes(item.colour) ? item.colour : 'blue', number: z.number().int().min(1).max(999).catch(1).parse(item.number) } : null;
  }
  route('channels', channelsInput, async (tx, { items, taken, ...ids }, user) => {
    const { list } = await owned(tx, user, ids), used = new Set(taken), result = [];
    for (const item of items) {
      // By number, as the file is, so two of the same name are each found again.
      const here = await tx.all('SELECT id,kind,ready_key,name,number,config_json FROM channels WHERE profile_id=? AND user_id=? ORDER BY number FOR UPDATE', user.profile_id, user.id), own = here.filter(row => row.kind === 'own'), key = readyKey.parse(item.key);
      const free = own.filter(row => !used.has(row.id));
      let found = own.find(row => row.id === item.id)?.id ?? free.find(row => key && row.ready_key === key)?.id ?? free.find(row => row.name === item.name)?.id;
      // One that is still here showed a list that was deleted, and is back under another id.
      const row = here.find(other => other.id === found), linked = row && JSON.stringify(JSON.parse(row.config_json, (field, value) => field === 'list' ? list(value) ?? value : value));
      if (row && linked !== JSON.stringify(JSON.parse(row.config_json))) await tx.run('UPDATE channels SET config_json=?,updated_at=wadi_now() WHERE id=?', linked, found);
      const channel = found || own.length >= MAX_CHANNELS ? null : channelOf(item, list);
      if (channel) {
        const ready = key && here.find(row => row.ready_key === key), numbers = new Set(here.flatMap(row => row === ready && row.kind === 'ready' ? [] : [row.number]));
        // The one made for this profile meanwhile is the same channel.
        if (ready?.kind === 'ready') await tx.run('DELETE FROM channels WHERE id=?', ready.id);
        let { number } = channel;
        while (numbers.has(number)) number = number % 999 + 1;
        found = randomUUID();
        await tx.run("INSERT INTO channels(id,user_id,profile_id,kind,ready_key,number,name,colour,config_json,updated_at) VALUES(?,?,?,'own',?,?,?,?,?,wadi_now())", found, user.id, user.profile_id, ready?.kind === 'own' ? null : key, number, channel.name, channel.colour, JSON.stringify(channel.config));
        const aired = airedSchema.parse(item.aired ?? {});
        // An empty timetable is filled the first time it is looked at, and goes on from here.
        if (Object.keys(aired).length) await tx.run('INSERT INTO channel_schedules(channel_id,schedule_json) VALUES(?,?)', found, JSON.stringify({ schedule: { items: [], aired }, hold: null, names: {}, salt: randomUUID() }));
      }
      if (found) used.add(found);
      result.push(found ?? null);
    }
    return { ids: result };
  });

  /** The top of Home. When nothing that was on is here, Made for you is. */
  function heroOf(hero, row) {
    if (!hero.sources) return { ...hero, source: row(hero.source) ?? 'auto' };
    const here = topSources(hero).flatMap(({ key, on }) => row(key) ? [{ key: row(key), on }] : []);
    const sources = hero.hidden || here.some(source => source.on) ? here : here.map(source => ({ ...source, on: source.key === 'auto' }));
    return { ...hero, sources, source: sources.find(source => source.on)?.key ?? row(hero.source) ?? 'auto' };
  }
  /** The rows of Home, without those of lists and addons that are not here. */
  function layoutOf(layout, { list, addon }) {
    const row = key => {
      const [, type, old, rest = ''] = /^(catalog|watchlist):([^:]+)(:.*)?$/s.exec(key) ?? [], here = type && (type === 'catalog' ? addon : list)(old);
      return type ? here && `${type}:${here}${rest}` : /^[a-z_]{1,40}$/.test(key) ? key : null;
    };
    const rows = keys => keys.flatMap(key => row(key) ?? []), pages = Object.entries(layout.pages).map(([name, page]) => [name, { ...page, order: rows(page.order), hidden: rows(page.hidden),
      ...page.catalogModes && { catalogModes: Object.fromEntries(Object.entries(page.catalogModes).flatMap(([key, mode]) => row(key) ? [[row(key), mode]] : [])) } }]);
    return { ...layout, pages: Object.fromEntries(pages), ...layout.hero && { hero: heroOf(layout.hero, row) }, ...layout.newEpisodes && { newEpisodes: { ...layout.newEpisodes, listId: list(layout.newEpisodes.listId) ?? '' } } };
  }
  // A part of Home from another version of Wadi is left out, not all of Home with it.
  const layoutSchema = schemas.layout.extend(Object.fromEntries(['hero', 'newEpisodes', 'madeForYou'].map(key => [key, schemas.layout.shape[key].catch(undefined)])));
  route('settings', settingsInput, async (tx, { items: [item], ...ids }, user) => {
    const here = await owned(tx, user, ids);
    // Empty is a choice too: the defaults. What cannot be read leaves things as they are.
    const read = (schema, value, change = result => result) => {
      if (value && typeof value === 'object' && !Object.keys(value).length) return '{}';
      const result = schema.safeParse(value);
      return result.success ? JSON.stringify(change(result.data)) : null;
    };
    const values = [read(layoutSchema, item.layout, layout => layoutOf(layout, here)), read(schemas.playback, item.playback), read(schemas.automatic, item.automatic, value => ({ ...value, preferredAddon: here.addon(value.preferredAddon) ?? '' })), read(schemas.subtitles, item.subtitles)];
    const columns = ['browse_layout_json', 'playback_prefs_json', 'auto_playback_json', 'subtitle_style_json'];
    await tx.run(`INSERT INTO user_settings AS s (user_id,profile_id,${columns},skip_segments_enabled) VALUES(?,?,${columns.map(() => "COALESCE(?,'{}')")},?)
      ON CONFLICT(user_id,profile_id) DO UPDATE SET ${columns.map(column => `${column}=COALESCE(?,s.${column})`)},skip_segments_enabled=excluded.skip_segments_enabled,updated_at=wadi_now()`, user.id, user.profile_id, ...values, item.skip, ...values);
  });
  // Choices for a title or a device's first defaults, from before those stayed on the device.
  route('player', playerInput, async (tx, { items }, user) => {
    const rows = unique(items, item => [item.type, item.id]).flatMap(({ value, ...item }) => { const read = schemas.player.safeParse(value); return read.success ? [{ ...item, value: JSON.stringify(read.data) }] : []; });
    if (rows.length) await tx.run('INSERT INTO player_settings(profile_id,media_type,media_id,value) SELECT ?,t.type,t.id,t.value FROM json_to_recordset(?::json) AS t(type text,id text,value text) ON CONFLICT(profile_id,media_type,media_id) DO UPDATE SET value=excluded.value', user.profile_id, JSON.stringify(rows));
  });
}
