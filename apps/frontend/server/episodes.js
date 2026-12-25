import { z } from 'zod';
import { ignoreExpected } from './log.js';
const text = value => typeof value === 'string' && value.trim() ? value.trim() : undefined;
const integer = value => (typeof value === 'number' || typeof value === 'string' && /^\d+$/.test(value)) && Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
const dateSchema = z.iso.date();
// Some addons leave out the seconds.
const instantSchema = z.union([z.iso.datetime({ offset: true }), z.iso.datetime({ offset: true, precision: -1 })]);
export function episodeRelease(value) {
  if (dateSchema.safeParse(value).success) return { released: value, releasePrecision: 'date' };
  if (instantSchema.safeParse(value).success) return { released: new Date(value).toISOString(), releasePrecision: 'instant' };
  return { releasePrecision: 'unknown' };
}
export function normalizeEpisodes(videos) {
  if (!Array.isArray(videos)) throw Object.assign(new Error('Provider did not return an episode list'), { status: 502 });
  return videos.flatMap(video => {
    if (!video || typeof video !== 'object' || !text(video.id)) return [];
    const season = integer(video.season), episode = integer(video.episode);
    return [{ id: text(video.id), title: text(video.title) ?? text(video.name) ?? (season !== null && episode !== null ? `S${season} E${episode}` : text(video.id)), season, episode,
      ...episodeRelease(video.released), overview: text(video.overview) ?? text(video.description), thumbnail: text(video.thumbnail) ?? text(video.poster) }];
  });
}
export function mergeEpisodeSources(sources, watchStates = [], now = Date.now()) {
  const byEpisode = new Map();
  for (const source of sources) for (const episode of source.episodes) {
    const key = episode.season !== null && episode.episode !== null ? `episode:${episode.season}:${episode.episode}` : `id:${episode.id}`;
    const previous = byEpisode.get(key);
    if (!previous) byEpisode.set(key, { ...episode, videoIds: [episode.id], addonIds: [source.addonId], releaseConflicting: false });
    else {
      if (!previous.videoIds.includes(episode.id)) previous.videoIds.push(episode.id);
      if (!previous.addonIds.includes(source.addonId)) previous.addonIds.push(source.addonId);
      if (episode.released && previous.released) {
        const differentDay = episode.released.slice(0, 10) !== previous.released.slice(0, 10);
        const differentInstant = episode.releasePrecision === 'instant' && previous.releasePrecision === 'instant' && episode.released !== previous.released;
        if (differentDay || differentInstant) previous.releaseConflicting = true;
        else if (episode.releasePrecision === 'instant') Object.assign(previous, { released: episode.released, releasePrecision: 'instant' });
      }
      if (!previous.released && episode.released) Object.assign(previous, { released: episode.released, releasePrecision: episode.releasePrecision });
      previous.thumbnail ??= episode.thumbnail; previous.overview ??= episode.overview;
    }
  }
  return [...byEpisode.values()].sort((a,b) => (a.season ?? Infinity) - (b.season ?? Infinity) || (a.episode ?? Infinity) - (b.episode ?? Infinity) || a.id.localeCompare(b.id)).map(episode => {
    const state = watchStates.filter(state => episode.videoIds.includes(state.video_id)).sort((a,b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))[0];
    // A date-only release has no known time. Treat today as unconfirmed until the UTC day ends.
    const releasedAt = episode.released && !episode.releaseConflicting ? Date.parse(episode.released) + (episode.releasePrecision === 'date' ? 86400000 : 0) : NaN;
    return { ...episode, releaseState: !Number.isFinite(releasedAt) ? 'unknown' : releasedAt <= now ? 'released' : 'upcoming', watched: Boolean(state?.watched), position_seconds: state?.position_seconds ?? 0 };
  });
}

const suppliesMetadata = (addon, type, id) => addon.manifest.resources.some(resource => {
  const name = typeof resource === 'string' ? resource : resource.name;
  const types = typeof resource === 'string' ? addon.manifest.types : resource.types;
  const prefixes = typeof resource === 'string' ? addon.manifest.idPrefixes : resource.idPrefixes;
  return name === 'meta' && types.includes(type) && (!prefixes.length || prefixes.some(prefix => id.startsWith(prefix)));
});
// The key of cleared_episodes holds two of these, and Postgres refuses one over 2,700 bytes.
const videoId = z.string().min(1).max(512).refine(value => Buffer.byteLength(value) <= 1000 && !value.includes('\0'));
const MAX_CLEARED = 10000;
/** Takes episodes out of the bell's list, inside a transaction that holds the profile. Of two times the later counts. */
export async function clearEpisodes(tx, profile, items, now = Date.now()) {
  await tx.run(`INSERT INTO cleared_episodes(profile_id,media_id,video_id,cleared_at) SELECT ?,show,video,max(at) FROM json_to_recordset(?::json) AS t(show text,video text,at text) GROUP BY show,video
    ON CONFLICT(profile_id,media_id,video_id) DO UPDATE SET cleared_at=GREATEST(cleared_episodes.cleared_at,excluded.cleared_at)`, profile, JSON.stringify(items));
  // Those are too old by now to be listed at all, or more than anyone could have cleared by hand.
  await tx.run('DELETE FROM cleared_episodes WHERE profile_id=? AND (cleared_at<? OR (media_id,video_id) IN (SELECT media_id,video_id FROM cleared_episodes WHERE profile_id=? ORDER BY cleared_at DESC OFFSET ?))', profile, new Date(now - 100 * 86400000).toISOString(), profile, MAX_CLEARED);
}
const clearedInput = z.object({ items: z.array(z.object({ media_id: videoId, video_ids: z.array(videoId).min(1).max(1000) })).min(1).max(50), cleared: z.boolean() });
// The longest time a viewer can choose is 90 days back. A week ahead, so an app left open lists an episode when it comes out.
const inReleaseWindow = (episode, now) => episode.released && Date.parse(episode.released) >= now - 91 * 86400000 && Date.parse(episode.released) <= now + 8 * 86400000;

export function addEpisodeRoutes(app, { db, userAddons, fetchMetadata, clock = Date.now, ttlMs = 6 * 60 * 60 * 1000 }) {
  const pending = new Map();
  const isFresh = (cached, addon) => Boolean(cached) && cached.source_version === addon.updated_at && clock() - Date.parse(cached.fetched_at) < ttlMs;
  // Recent releases for every tracked show from the stored catalogs, without asking an addon.
  // Shows whose catalogs are missing or old are marked so the client refreshes only those.
  async function withReleases(req, shows) {
    if (!shows.length) return shows;
    const ids = shows.map(show => show.media_id);
    const [addons, catalogs, states] = [
      await userAddons(req),
      await db.all("SELECT * FROM episode_catalogs WHERE user_id=? AND media_type='series' AND media_id=ANY(?)", req.user.id, ids),
      await db.all("SELECT media_id,video_id,watched,position_seconds,updated_at FROM watch_states WHERE user_id=? AND profile_id=? AND media_type='series' AND media_id=ANY(?)", req.user.id, req.user.profile_id, ids),
    ];
    return shows.map(show => {
      const sources = addons.filter(addon => suppliesMetadata(addon, 'series', show.media_id)).map(addon => ({ addon, cached: catalogs.find(row => row.addon_id === addon.id && row.media_id === show.media_id) }));
      const known = sources.filter(source => source.cached).map(({ addon, cached }) => ({ addonId: addon.id, episodes: JSON.parse(cached.episodes_json) }));
      return { ...show, fresh: sources.every(({ addon, cached }) => isFresh(cached, addon)), episodes: mergeEpisodeSources(known, states.filter(state => state.media_id === show.media_id), clock()).filter(episode => inReleaseWindow(episode, clock())) };
    });
  }
  // Travels with the shared answer, so the bell needs no request of its own.
  const readBell = async ({ profile_id }) => {
    const row = await db.get(`SELECT (SELECT opened_at FROM new_episodes_opened WHERE profile_id=?) AS opened_at,
      (SELECT json_agg(json_build_array(media_id,video_id)) FROM cleared_episodes WHERE profile_id=?) AS cleared`, profile_id, profile_id);
    return { opened_at: row.opened_at, cleared: row.cleared ?? [] };
  };
  app.put('/api/new-episodes/opened', async (req, res) => {
    const opened_at = new Date(clock()).toISOString();
    await db.run('INSERT INTO new_episodes_opened(profile_id,opened_at) VALUES(?,?) ON CONFLICT(profile_id) DO UPDATE SET opened_at=excluded.opened_at', req.user.profile_id, opened_at);
    res.json({ opened_at });
  });
  app.put('/api/new-episodes/cleared', async (req, res) => {
    const { items, cleared } = clearedInput.parse(req.body), profile = req.user.profile_id;
    const at = new Date(clock()).toISOString(), episodes = items.flatMap(item => item.video_ids.map(video => ({ show: item.media_id, video, at })));
    await db.transaction(async tx => {
      // Two devices clearing the same episodes take turns, instead of each waiting for the other.
      await tx.get('SELECT 1 FROM profiles WHERE id=? FOR NO KEY UPDATE', profile);
      if (cleared) await clearEpisodes(tx, profile, episodes, clock());
      else await tx.run('DELETE FROM cleared_episodes WHERE profile_id=? AND (media_id,video_id) IN (SELECT show,video FROM json_to_recordset(?::json) AS t(show text,video text))', profile, JSON.stringify(episodes));
    });
    res.sendStatus(204);
  });
  app.get('/api/episode-library', async (req, res) => {
    const parsed = z.string().max(512).optional().safeParse(req.query.listId);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid list ID' });
    const params = [req.user.id, req.user.profile_id];
    if (parsed.data) params.push(parsed.data);
    // Of a big library, the shows watched or saved last.
    const rows = await db.all(`SELECT media_id,title,poster FROM (SELECT DISTINCT ON (media_id) media_id,title,poster,created_at FROM list_items WHERE user_id=? AND profile_id=? AND media_type='series' ${parsed.data ? 'AND list_id=?' : ''} ORDER BY media_id,created_at DESC) saved
      ORDER BY GREATEST(created_at,(SELECT max(updated_at) FROM watch_states w WHERE w.user_id=? AND w.profile_id=? AND w.media_type='series' AND w.media_id=saved.media_id)) DESC,media_id LIMIT 51`, ...params, req.user.id, req.user.profile_id);
    const shows = rows.slice(0,50);
    const truncated = rows.length > 50;
    if (req.query.releases !== '1') return res.json({ items: shows, truncated });
    const [items, bell] = await Promise.all([withReleases(req, shows), readBell(req.user)]);
    res.json({ items, truncated, bell });
  });
  app.get('/api/episodes/:type/:id', async (req, res) => {
    const { type, id } = req.params;
    if (type !== 'series' || !id || id.length > 512) return res.status(400).json({ error: 'A series ID is required' });
    const addons = (await userAddons(req)).filter(addon => suppliesMetadata(addon, type, id));
    const sources = await Promise.all(addons.map(async addon => {
      const cached = await db.get('SELECT * FROM episode_catalogs WHERE user_id=? AND addon_id=? AND media_type=? AND media_id=?', req.user.id, addon.id, type, id);
      if (isFresh(cached, addon)) return { addonId: addon.id, episodes: JSON.parse(cached.episodes_json), fetchedAt: cached.fetched_at, stale: false };
      const key = JSON.stringify([req.user.id, addon.id, type, id, addon.updated_at]);
      if (!pending.has(key)) {
        const fetch = async () => {
          const response = await fetchMetadata(addon, type, id);
          const episodes = normalizeEpisodes(response?.meta?.videos);
          const fetchedAt = new Date(clock()).toISOString();
          await db.run('INSERT INTO episode_catalogs(user_id,addon_id,media_type,media_id,source_version,episodes_json,fetched_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id,addon_id,media_type,media_id) DO UPDATE SET source_version=excluded.source_version,episodes_json=excluded.episodes_json,fetched_at=excluded.fetched_at', req.user.id, addon.id, type, id, addon.updated_at, JSON.stringify(episodes), fetchedAt);
          return { addonId: addon.id, episodes, fetchedAt, stale: false };
        };
        pending.set(key, fetch().finally(() => pending.delete(key)));
      }
      try { return await pending.get(key); }
      catch (error) { ignoreExpected(error); return { addonId: addon.id, episodes: cached ? JSON.parse(cached.episodes_json) : [], fetchedAt: cached?.fetched_at ?? null, stale: true, error: 'Episode metadata could not be refreshed' }; }
    }));
    const watched = await db.all('SELECT video_id,watched,position_seconds,updated_at FROM watch_states WHERE user_id=? AND profile_id=? AND media_type=? AND media_id=?', req.user.id, req.user.profile_id, type, id);
    res.json({ media_type: type, media_id: id, items: mergeEpisodeSources(sources, watched, clock()), stale: sources.some(source => source.stale), sources: sources.map(({addonId,fetchedAt,stale,error}) => ({addonId,fetchedAt,stale,...(error ? {error} : {})})) });
  });
}
