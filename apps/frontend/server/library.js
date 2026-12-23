// What this account's addons say about titles, and what this profile did with them.
// All addon calls made for picks and channels go through here, so they are bounded in one place.
import { normalizeEpisodes } from './episodes.js';
import { titleFacts } from './title-facts.js';

const HOUR = 3600000, DAY = 24 * HOUR;
const MAX_CATALOGS = 6, ITEMS_PER_CATALOG = 60, CONCURRENCY = 2;
// Facts that came free say nothing about whether a lookup was tried.
const NEVER = new Date(0).toISOString();
const age = (at, now) => at ? now - Date.parse(at) : Infinity;

/** Run at most `CONCURRENCY` jobs at once and start no new ones after the deadline. */
export async function gently(jobs, deadline) {
  const queue = [...jobs];
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => { while (queue.length && Date.now() < deadline) await queue.shift()(); }));
}
const supportsMeta = (addon, type, id) => addon.manifest.resources.some(resource => {
  const { name, types, idPrefixes } = typeof resource === 'string' ? { name: resource, types: addon.manifest.types, idPrefixes: addon.manifest.idPrefixes } : resource;
  return name === 'meta' && types.includes(type) && (!idPrefixes.length || idPrefixes.some(prefix => id.startsWith(prefix)));
});
/** Browsable film and series catalogs, taking turns between types so neither fills the budget. */
export function poolCatalogs(addons) {
  const browsable = addons.filter(addon => addon.manifest.behaviorHints?.adult !== true).flatMap(addon => ['movie', 'series'].flatMap(type =>
    addon.manifest.catalogs.filter(catalog => catalog.type === type && !(Array.isArray(catalog.extra) && catalog.extra.some(extra => extra?.isRequired)) && !catalog.extraRequired?.length)
      .slice(0, 2).map(catalog => ({ addon, type, id: catalog.id }))));
  const byType = ['movie', 'series'].map(type => browsable.filter(catalog => catalog.type === type));
  return byType[0].flatMap((catalog, index) => [catalog, byType[1][index]]).concat(byType[1].slice(byType[0].length)).filter(Boolean).slice(0, MAX_CATALOGS);
}

export function library({ db, userAddons, fetchMetadata, fetchCatalog, clock = Date.now }) {
  const stamp = () => new Date(clock()).toISOString();
  const saveFacts = (userId, type, id, facts) => db.run('INSERT INTO title_facts(user_id,media_type,media_id,facts_json,attempted_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,media_type,media_id) DO UPDATE SET facts_json=COALESCE(excluded.facts_json,title_facts.facts_json),attempted_at=excluded.attempted_at',
    userId, type, id, facts ? JSON.stringify(facts) : null, stamp());

  /** Titles this account's catalogs offer. A catalog that fails keeps its last good copy. */
  async function pool(user, deadline) {
    const catalogs = poolCatalogs(await userAddons({ user }));
    const saved = new Map((await db.all('SELECT * FROM catalog_snapshots WHERE user_id=?', user.id)).map(row => [JSON.stringify([row.addon_id, row.media_type, row.catalog_id]), row]));
    const now = clock();
    const entries = catalogs.map(catalog => {
      const row = saved.get(JSON.stringify([catalog.addon.id, catalog.type, catalog.id]));
      const current = row?.source_version === catalog.addon.updated_at ? row : undefined;
      return { ...catalog, row: current, items: current ? JSON.parse(current.items_json) : [] };
    });
    await gently(entries.filter(({ row }) => age(row?.fetched_at, now) > 20 * HOUR && age(row?.attempted_at, now) > 10 * 60000).map(entry => async () => {
      const response = await fetchCatalog(entry.addon, entry.type, entry.id).catch(() => null);
      const items = Array.isArray(response?.metas) ? response.metas.slice(0, ITEMS_PER_CATALOG).flatMap(meta => titleFacts(meta, entry.type) ?? []) : null;
      if (items) entry.items = items;
      await db.run('INSERT INTO catalog_snapshots(user_id,addon_id,media_type,catalog_id,source_version,items_json,fetched_at,attempted_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(user_id,addon_id,media_type,catalog_id) DO UPDATE SET source_version=excluded.source_version,items_json=excluded.items_json,fetched_at=excluded.fetched_at,attempted_at=excluded.attempted_at',
        user.id, entry.addon.id, entry.type, entry.id, entry.addon.updated_at, JSON.stringify(entry.items), items ? stamp() : entry.row?.fetched_at ?? null, stamp()).catch(() => { /* The addon was removed meanwhile. */ });
    }), deadline);
    return entries.flatMap(({ items }) => {
      const rated = items.filter(item => item.rating !== undefined).length >= items.length / 2;
      return items.map((facts, position) => ({ facts, position, size: items.length, rated }));
    });
  }

  /** One metadata lookup, tried against at most two addons. An episode list that comes with it is kept too. */
  async function lookup(user, addons, type, id) {
    let found = null;
    for (const addon of addons.filter(item => supportsMeta(item, type, id)).slice(0, 2)) {
      const meta = (await fetchMetadata(addon, type, id).catch(() => null))?.meta;
      found ??= titleFacts(meta && { ...meta, id }, type);
      if (type === 'series' && Array.isArray(meta?.videos)) await db.run('INSERT INTO episode_catalogs(user_id,addon_id,media_type,media_id,source_version,episodes_json,fetched_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id,addon_id,media_type,media_id) DO UPDATE SET source_version=excluded.source_version,episodes_json=excluded.episodes_json,fetched_at=excluded.fetched_at',
        user.id, addon.id, type, id, addon.updated_at, JSON.stringify(normalizeEpisodes(meta.videos)), stamp()).catch(() => { /* The addon was removed meanwhile. */ });
      if (found && (type === 'movie' || meta?.videos?.length)) break;
    }
    await saveFacts(user.id, type, id, found);
    return found;
  }

  /**
   * Everything this profile did that says something about taste. Facts come free from saved
   * lists and catalog copies; only titles found in neither cost a lookup, a few per call.
   */
  async function history(user, { day, offered = [], deadline, lookups = 6 }) {
    const watched = await db.all(`SELECT media_type,media_id,count(*) FILTER (WHERE watched=1)::int AS finished,max(updated_at) AS at,
      max(CASE WHEN duration_seconds>0 THEN position_seconds::float/duration_seconds END) FILTER (WHERE watched=0) AS progress,max(dismissed_at) FILTER (WHERE watched=0) AS removed_at
      FROM watch_states WHERE user_id=? AND profile_id=? AND (watched=1 OR position_seconds>0) GROUP BY media_type,media_id ORDER BY max(updated_at) DESC,media_id`, user.id, user.profile_id);
    const listed = await db.all('SELECT DISTINCT ON (media_type,media_id) media_type,media_id,created_at AS at FROM list_items WHERE user_id=? AND profile_id=? ORDER BY media_type,media_id,created_at DESC', user.id, user.profile_id);
    const dismissed = await db.all('SELECT media_type,media_id,created_at AS at FROM pick_dismissals WHERE profile_id=?', user.profile_id);
    const startOfDay = Date.parse(`${day}T00:00:00Z`);
    const events = [
      ...watched.map(row => ({ ...row, episodes: row.finished,
        signal: row.finished ? row.media_type === 'series' ? 'watched' : 'finished'
          // Taken out of Continue Watching before halfway. Later than that it was as good as finished.
          : row.removed_at ? (row.progress ?? 0) < 0.5 ? 'removed' : null
          // Stopped early and left alone for two weeks. Anything more recent is simply in progress.
          : row.progress !== null && row.progress < 0.25 && startOfDay - Date.parse(row.at) > 14 * DAY ? 'quit' : null })),
      ...listed.map(row => ({ ...row, signal: 'saved' })), ...dismissed.map(row => ({ ...row, signal: 'dismissed' })),
    ].filter(item => ['movie', 'series'].includes(item.media_type));
    const key = item => `${item.media_type}:${item.media_id}`;
    // Titles in progress say nothing yet, but their names keep them from being suggested under another addon's id.
    const latest = new Map();
    for (const item of events.toSorted((a, b) => Number(b.signal !== 'saved') - Number(a.signal !== 'saved') || b.at.localeCompare(a.at))) if (!latest.has(key(item))) latest.set(key(item), item);
    const wanted = [...latest.values()].slice(0, 200);
    const known = new Map((await db.all('SELECT media_type,media_id,facts_json,attempted_at FROM title_facts WHERE user_id=?', user.id)).map(row => [key(row), row]));
    const facts = new Map([...known].flatMap(([id, row]) => row.facts_json ? [[id, JSON.parse(row.facts_json)]] : []));
    const free = new Map(offered.map(item => [`${item.facts.type}:${item.facts.id}`, item.facts]));
    const missing = wanted.filter(item => !facts.has(key(item)));
    // Saved lists keep the addon's own description of a title. Leave its episode list behind.
    const saved = missing.filter(item => item.signal === 'saved' && !free.has(key(item)));
    const rows = saved.length ? await db.all(`SELECT DISTINCT ON (media_type,media_id) media_type,media_id,(meta_json::jsonb - 'videos')::text AS meta FROM list_items
      WHERE user_id=? AND profile_id=? AND meta_json IS NOT NULL AND media_id=ANY(?::text[]) ORDER BY media_type,media_id`, user.id, user.profile_id, saved.map(item => item.media_id)).catch(() => []) : [];
    for (const row of rows) { const own = titleFacts({ ...JSON.parse(row.meta), id: row.media_id }, row.media_type); if (own?.genres.length) free.set(key(row), own); }
    const found = missing.filter(item => free.has(key(item)));
    for (const item of found) facts.set(key(item), free.get(key(item)));
    if (found.length) await db.run('INSERT INTO title_facts(user_id,media_type,media_id,facts_json,attempted_at) SELECT ?,t.*,? FROM unnest(?::text[],?::text[],?::text[]) t ON CONFLICT(user_id,media_type,media_id) DO UPDATE SET facts_json=excluded.facts_json',
      user.id, NEVER, found.map(item => item.media_type), found.map(item => item.media_id), found.map(item => JSON.stringify(free.get(key(item)))));
    const lookable = missing.filter(item => !facts.has(key(item)) && age(known.get(key(item))?.attempted_at, clock()) > 7 * DAY);
    let addons;
    await gently(lookable.slice(0, lookups).map(item => async () => {
      addons ??= userAddons({ user });
      const result = await lookup(user, await addons, item.media_type, item.media_id);
      if (result) facts.set(key(item), result);
    }), deadline);
    return {
      signals: events.filter(item => item.signal && facts.has(key(item))).map(item => ({ facts: facts.get(key(item)), signal: item.signal, episodes: item.episodes, at: item.at })),
      // Anything started, saved or dismissed is already known to them, whether or not we have its facts.
      seen: new Map(events.map(item => [key(item), facts.get(key(item))])),
      pending: Math.max(0, lookable.length - lookups),
    };
  }
  return { pool, history, lookup, saveFacts };
}
