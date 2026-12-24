// Turns the titles a channel names into programmes with lengths. Reads what is saved first;
// the few addon lookups it does make are counted against the caller's budget.
import { mergeEpisodeSources } from './episodes.js';
import { gently } from './library.js';

const DAY = 86400000;
const keyOf = (type, id) => `${type}:${id}`;
const lengthKey = (type, id, video) => `${type}:${id}|${video ?? ''}`;
const SHORT_GENRES = ['comedy', 'animation', 'kids'];

function guess(type, facts) {
  if (facts?.runtime) return facts.runtime * 60;
  return type === 'movie' ? 110 * 60 : (facts?.genres?.some(genre => SHORT_GENRES.includes(genre)) ? 25 : 45) * 60;
}
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

export function channelTitles({ db, titles, userAddons, clock = Date.now }) {
  /** Real lengths known to this account, from channels and from this profile's own watching. */
  async function lengths(user, ids) {
    const rows = await db.all(`SELECT media_type,media_id,video_id,seconds FROM measured_lengths WHERE user_id=? AND media_id=ANY(?::text[])
      UNION ALL SELECT media_type,media_id,COALESCE(video_id,''),duration_seconds FROM watch_states WHERE user_id=? AND profile_id=? AND duration_seconds BETWEEN 60 AND 43200 AND media_id=ANY(?::text[])`, user.id, ids, user.id, user.profile_id, ids);
    return new Map(rows.reverse().map(row => [lengthKey(row.media_type, row.media_id, row.video_id), row.seconds]));
  }
  /**
   * Resolve [{type,id,name?,poster?}] to Map(key -> title with episodes). `budget.lookups` is shared
   * between calls. `pending` counts titles that still need a lookup nobody has made.
   */
  async function resolve(user, wanted, { deadline, budget }) {
    const unique = [...new Map(wanted.map(title => [keyOf(title.type, title.id), title])).values()], ids = unique.map(title => title.id);
    const load = async () => {
      const [facts, episodes] = await Promise.all([
        db.all('SELECT media_type,media_id,facts_json,attempted_at FROM title_facts WHERE user_id=? AND media_id=ANY(?::text[])', user.id, ids),
        db.all("SELECT addon_id,media_id,episodes_json,fetched_at FROM episode_catalogs WHERE user_id=? AND media_type='series' AND media_id=ANY(?::text[])", user.id, ids),
      ]);
      return { facts: new Map(facts.map(row => [keyOf(row.media_type, row.media_id), row])), episodes: Map.groupBy(episodes, row => row.media_id) };
    };
    let saved = await load();
    const now = clock();
    const needs = title => {
      const tried = saved.facts.get(keyOf(title.type, title.id));
      const rested = !tried || now - Date.parse(tried.attempted_at) > 3600000;
      if (title.type === 'movie') return !tried?.facts_json && !title.runtime && (!tried || now - Date.parse(tried.attempted_at) > 7 * DAY) ? 'now' : null;
      const rows = saved.episodes.get(title.id);
      if (!rows || !title.name && !tried?.facts_json) return rested ? 'now' : null;
      return rested && rows.every(row => now - Date.parse(row.fetched_at) > 2 * DAY) ? 'soon' : null;
    };
    const queue = ['now', 'soon'].flatMap(when => unique.filter(title => needs(title) === when)).slice(0, budget.lookups);
    let done = 0;
    if (queue.length) {
      budget.lookups -= queue.length;
      const addons = await userAddons({ user });
      await gently(queue.map(title => async () => { await titles.lookup(user, addons, title.type, title.id); done++; }), deadline);
      saved = await load();
    }
    const pending = unique.filter(title => needs(title) === 'now').length;
    const [states, measured] = await Promise.all([
      db.all("SELECT media_id,video_id,watched,position_seconds,updated_at FROM watch_states WHERE user_id=? AND profile_id=? AND media_type IN ('movie','series') AND media_id=ANY(?::text[])", user.id, user.profile_id, ids),
      lengths(user, ids),
    ]);
    const watched = Map.groupBy(states, row => row.media_id);
    const result = new Map();
    for (const title of unique) {
      const key = keyOf(title.type, title.id), row = saved.facts.get(key);
      const facts = row?.facts_json ? JSON.parse(row.facts_json) : null;
      const base = { key, type: title.type, id: title.id, name: facts?.name ?? title.name, poster: facts?.poster ?? title.poster, background: facts?.background ?? title.background, releaseInfo: facts?.releaseInfo ?? title.releaseInfo, description: facts?.description?.slice(0, 220) };
      const art = base.background ?? base.poster;
      const states = watched.get(title.id) ?? [];
      if (title.type === 'movie') {
        const seconds = measured.get(lengthKey('movie', title.id)) ?? guess('movie', facts ?? title);
        result.set(key, { ...base, seasons: [], episodes: [{ video: null, seconds, art, label: ['Film', base.releaseInfo].filter(Boolean).join(', '), watched: states.some(state => state.watched) }] });
        continue;
      }
      const all = mergeEpisodeSources((saved.episodes.get(title.id) ?? []).map(item => ({ addonId: item.addon_id, episodes: JSON.parse(item.episodes_json) })), states, now).filter(item => item.releaseState !== 'upcoming' && !item.releaseConflicting);
      const known = all.map(item => measured.get(lengthKey('series', title.id, item.id))).filter(Boolean);
      const usual = known.length ? median(known) : guess('series', facts ?? title);
      result.set(key, { ...base, seasons: [...new Set(all.map(item => item.season).filter(season => season !== null))], episodes: all.map(item => ({
        // What was watched can be saved under the id another addon gives the same episode.
        video: item.id, also: item.videoIds.length > 1 ? item.videoIds.slice(1) : undefined, seconds: measured.get(lengthKey('series', title.id, item.id)) ?? usual, art: item.thumbnail ?? art,
        season: item.season, started: item.position_seconds > 0 && !item.watched, watched: item.watched,
        label: item.season === null || item.episode === null ? undefined : `S${item.season} E${item.episode}`,
        title: /^(S\d+ ?E\d+|Episode \d+)$/i.test(item.title) ? undefined : item.title,
      })) });
    }
    return { titles: result, pending };
  }
  return { resolve };
}
/** Only the chosen seasons, or every regular one. Specials play when asked for, or when there is nothing else. */
export function inSeasons(title, seasons) {
  if (!title || title.type === 'movie') return title;
  const regular = title.episodes.filter(item => item.season !== 0);
  return { ...title, episodes: seasons?.length ? title.episodes.filter(item => seasons.includes(item.season)) : regular.length ? regular : title.episodes };
}
