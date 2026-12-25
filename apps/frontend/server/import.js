// Takes what the browser read from another app's export, a bounded part at a time. Every part can be sent again:
// nothing is added twice, and nothing newer in Wadi is changed.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { hasAddon, MAX_ADDONS } from '../shared/addon-links.js';
import { limitKey, rateLimiter } from './auth-throttle.js';
import { gently } from './library.js';
import { ignoreExpected } from './log.js';
import { readWatched, watchedEpisodes } from './stremio-watched.js';

/** Episode lists asked for at once, and when to stop starting new ones. Each takes at most ten seconds, and a request has thirty. */
const LISTS_AT_ONCE = 4, LISTS_MS = 12000;
/** The latest seen episodes of one show. Twelve endless ones in a request must not take all its time. */
const MAX_SEEN = 5000;
// Postgres stores neither.
const storable = value => value.isWellFormed() && !value.includes('\0');
export const plain = max => z.string().max(max).refine(storable);
export const text = max => z.string().trim().min(1).max(max).refine(storable);
// The index of what was watched holds two of these, and a row of it has to stay under 2,700 bytes.
export const identity = text(512).refine(value => Buffer.byteLength(value) <= 1000);
export const date = z.iso.datetime().transform(value => new Date(Math.min(Date.parse(value), Date.now())).toISOString());
export const seconds = z.number().int().nonnegative().max(1_000_000);
const poster = text(2048).refine(value => /^https:\/\/[^\s]+$/.test(value) && URL.canParse(value));
// What was set up in Wadi rather than in the link comes with it from a Wadi download.
const addonsInput = z.object({ urls: z.array(text(16384)).min(1).max(6), configs: z.array(z.record(z.string(), z.unknown()).nullable().refine(value => JSON.stringify(value).length <= 16384)).max(6).optional() }).strict();
const libraryInput = z.object({ items: z.array(z.object({ type: z.enum(['movie', 'series', 'tv']), id: identity, name: text(512), poster: poster.optional(), year: text(100).optional(), at: date }).strict()).min(1).max(500) }).strict();
const historyInput = z.object({
  items: z.array(z.object({ type: z.enum(['movie', 'series']), id: identity, at: date, /** What it was left at. */ video: identity.optional(), position: seconds, duration: seconds.min(1).optional(), watched: z.boolean(),
    /** Stremio's list of seen episodes. */ seen: text(8192).optional(), /** Not in Continue Watching. */ hidden: z.boolean() }).strict()).min(1).max(500).refine(items => items.filter(item => item.seen).length <= 12),
  /** Whether addons may be asked for episode lists that are not known yet. */
  ask: z.boolean(),
}).strict();

export function addImportRoutes(app, { db, titles, userAddons, savedList, readManifest, transport }) {
  const limit = rateLimiter(db, { scope: 'import' });
  const admit = (req, res) => limit(res, [[limitKey('user', req.user.id, 'import'), 2000, 3600]], 'imports');

  app.post('/api/import/addons', async (req, res) => {
    await admit(req, res);
    const { urls, configs } = addonsInput.parse(req.body);
    const installedNow = async run => (await run.all('SELECT source_url,manifest_json FROM addons WHERE user_id=?', req.user.id)).map(row => ({ url: row.source_url, id: JSON.parse(row.manifest_json).id }));
    const before = await installedNow(db);
    const read = await Promise.all(urls.map(async url => {
      if (hasAddon({ url }, before)) return { url, status: 'already' };
      try { return { url, status: 'added', manifest: await readManifest(url) }; }
      catch (error) {
        if (!(error instanceof z.ZodError)) ignoreExpected(error);
        return { url, status: 'failed', error: error instanceof z.ZodError || !error.status ? 'The addon sent an unexpected answer.' : error.message };
      }
    }));
    // They may have taken a while to answer. One import at a time from here, so the limit holds.
    const items = await db.transaction(async tx => {
      await tx.get('SELECT id FROM users WHERE id=? FOR UPDATE', req.user.id);
      const installed = await installedNow(tx), items = read.map(({ url, manifest, ...item }, index) => {
        if (!manifest) return item;
        if (hasAddon({ url, id: manifest.id }, installed)) return { status: 'already' };
        if (installed.length >= MAX_ADDONS) return { status: 'failed', error: `You can have up to ${MAX_ADDONS} addons.` };
        installed.push({ url, id: manifest.id });
        return { ...item, row: { id: randomUUID(), url, transport: transport(url), manifest: JSON.stringify(manifest), config: configs?.[index] ? JSON.stringify(configs[index]) : null } };
      });
      const rows = items.flatMap(({ row }) => row ?? []);
      if (rows.length) await tx.run(`INSERT INTO addons(id,user_id,source_url,transport,manifest_json,config_json,sort_order)
        SELECT t.id,?,t.url,t.transport,t.manifest,t.config,(SELECT COALESCE(MAX(sort_order),-1) FROM addons WHERE user_id=?)+t.n::int
        FROM unnest(?::text[],?::text[],?::text[],?::text[],?::text[]) WITH ORDINALITY AS t(id,url,transport,manifest,config,n) ON CONFLICT DO NOTHING`,
        req.user.id, req.user.id, ...['id', 'url', 'transport', 'manifest', 'config'].map(key => rows.map(row => row[key])));
      return items;
    });
    res.json({ items: items.map(({ status, error }) => ({ status, error })) });
  });

  app.post('/api/import/library', async (req, res) => {
    await admit(req, res);
    const { items } = libraryInput.parse(req.body);
    const list = await savedList(req.user.id, req.user.profile_id);
    await db.run(`INSERT INTO list_items(id,list_id,user_id,profile_id,media_type,media_id,title,poster,release_info,created_at)
      SELECT t.key,?,?,?,t.type,t.id,t.name,t.poster,t.year,t.at FROM json_to_recordset(?::json) AS t(key text,type text,id text,name text,poster text,year text,at text) ON CONFLICT DO NOTHING`,
      list, req.user.id, req.user.profile_id, JSON.stringify(items.map(item => ({ key: randomUUID(), ...item }))));
    res.json({ ok: true });
  });

  /** For each show, the episodes seen. Lists that are already known are used first, whatever their age: the ids stay the same. */
  async function seenEpisodes(user, items, ask) {
    const shows = new Map(items.flatMap(item => { const seen = item.seen && readWatched(item.seen); return seen ? [[item.id, seen]] : []; }));
    const found = new Map();
    const match = async ids => {
      if (!ids.length) return;
      for (const row of await db.all("SELECT media_id,episodes_json FROM episode_catalogs WHERE user_id=? AND media_type='series' AND media_id=ANY(?::text[])", user.id, ids)) {
        const episodes = found.has(row.media_id) ? null : watchedEpisodes(shows.get(row.media_id), JSON.parse(row.episodes_json));
        if (episodes) found.set(row.media_id, episodes.slice(-MAX_SEEN));
      }
    };
    await match([...shows.keys()]);
    const unknown = [...shows.keys()].filter(id => !found.has(id));
    if (ask && unknown.length) {
      const addons = await userAddons({ user });
      await gently(unknown.map(id => () => titles.lookup(user, addons, 'series', id)), Date.now() + LISTS_MS, LISTS_AT_ONCE);
      await match(unknown);
    }
    return { found, shows, missed: [...shows.keys()].filter(id => !found.has(id)).length };
  }

  app.post('/api/import/history', async (req, res) => {
    await admit(req, res);
    const { items, ask } = historyInput.parse(req.body);
    const { found, shows, missed } = await seenEpisodes(req.user, items, ask);
    const rows = new Map(), add = row => { if (row.video === null || identity.safeParse(row.video).success) rows.set(JSON.stringify([row.type, row.id, row.video]), { key: randomUUID(), ...row }); };
    for (const { type, id, at, video = null, position, duration = null, watched, hidden } of items) {
      // Without an episode list, the one the bits are counted from is still known to be seen.
      const bits = type === 'series' ? shows.get(id) : undefined, known = bits && found.get(id), seen = known ?? (bits && [bits.anchor]);
      // Only the last one has a date. The others go a second apart, so they keep their order.
      seen?.forEach((episode, index) => add({ type, id, video: episode, watched: 1, position: 0, duration: null, at: new Date(Date.parse(at) - (seen.length - 1 - index) * 1000).toISOString(), hidden: false }));
      const done = known ? known.includes(video) : watched || bits?.anchor === video;
      if (done || position) add({ type, id, video, watched: Number(done), position, duration, at, hidden });
    }
    // A place is hidden too when this profile has since watched something else of the same title. One that is in
    // Continue Watching stays there, and one put away since stays away.
    if (rows.size) await db.run(`INSERT INTO watch_states AS w (id,user_id,profile_id,media_type,media_id,video_id,watched,position_seconds,duration_seconds,created_at,updated_at,dismissed_at)
      SELECT t.key,?,?,t.type,t.id,t.video,t.watched,t.position,t.duration,t.at,t.at,CASE WHEN t.watched=0 AND (t.hidden OR EXISTS
        (SELECT 1 FROM watch_states o WHERE o.user_id=? AND o.profile_id=? AND o.media_type=t.type AND o.media_id=t.id AND o.updated_at>t.at AND (o.watched=1 OR o.position_seconds>0))) THEN t.at END
      FROM json_to_recordset(?::json) AS t(key text,type text,id text,video text,watched int,position int,duration int,at text,hidden boolean)
      ON CONFLICT(user_id,profile_id,media_type,media_id,COALESCE(video_id,'')) DO UPDATE SET watched=GREATEST(w.watched,excluded.watched),position_seconds=COALESCE(NULLIF(excluded.position_seconds,0),w.position_seconds),
        duration_seconds=COALESCE(excluded.duration_seconds,w.duration_seconds),updated_at=excluded.updated_at,
        dismissed_at=CASE WHEN w.dismissed_at>excluded.updated_at OR (w.dismissed_at IS NULL AND w.watched=0 AND w.position_seconds>0) THEN w.dismissed_at ELSE excluded.dismissed_at END WHERE excluded.updated_at>w.updated_at`,
      req.user.id, req.user.profile_id, req.user.id, req.user.profile_id, JSON.stringify([...rows.values()]));
    res.json({ missed });
  });
  return { admit };
}
