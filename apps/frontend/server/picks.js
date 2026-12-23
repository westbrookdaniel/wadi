import { z } from 'zod';
import { rankTitles, titleKeys } from './ranking.js';
import { madeForYou } from './made-for-you.js';

const dateSchema = z.iso.date();
const PICKS = 18;
/** The viewer's own date, so picks change overnight for them. At most a day away from the server's. */
export function viewerDay(value, now = Date.now()) {
  const ok = dateSchema.safeParse(value).success && Math.abs(Date.parse(value) + 43200000 - now) <= 1.6 * 86400000;
  return ok ? value : new Date(now).toISOString().slice(0, 10);
}
const view = ({ facts, reason, wildcard }) => ({ facts, reason, wildcard });

// Changes when this profile starts, finishes, saves or dismisses a title, or the account's
// addons change. Progress within a title does not count, so playing does not reshuffle picks.
const signatureSql = `(SELECT md5(COALESCE(string_agg(k, ',' ORDER BY k), '')) FROM (
  SELECT 'w:'||media_type||':'||media_id||':'||max(watched) AS k FROM watch_states WHERE user_id=? AND profile_id=? AND (watched=1 OR position_seconds>0) GROUP BY media_type,media_id
  UNION ALL SELECT DISTINCT 's:'||media_type||':'||media_id FROM list_items WHERE user_id=? AND profile_id=?
  UNION ALL SELECT 'd:'||media_type||':'||media_id FROM pick_dismissals WHERE profile_id=?
  UNION ALL SELECT 'a:'||id||':'||updated_at FROM addons WHERE user_id=?) signals)`;

export function addPickRoutes(app, { db, titles, clock = Date.now, budgetMs = 12000 }) {
  const running = new Map();
  const read = async (user, day) => {
    if (!user.profile_id) return { row: {}, items: [], stale: false };
    const row = await db.get(`SELECT p.*, ${signatureSql} AS current, (SELECT browse_layout_json FROM user_settings WHERE user_id=? AND profile_id=?) AS layout FROM (SELECT 1) one LEFT JOIN profile_picks p ON p.profile_id=?`,
      user.id, user.profile_id, user.id, user.profile_id, user.profile_id, user.id, user.id, user.profile_id, user.profile_id);
    const wants = madeForYou(row.layout);
    if (!wants.home && !wants.search && !wants.channels) return { row, items: [], stale: false, off: true };
    let items = row.picks_json ? JSON.parse(row.picks_json) : [];
    const changed = row.current !== row.signature;
    if (changed && items.length) {
      // Saved picks stay usable at once, minus anything started, saved or dismissed since.
      const gone = new Set((await db.all(`SELECT media_type||':'||media_id AS k FROM watch_states WHERE user_id=? AND profile_id=? AND (watched=1 OR position_seconds>0)
        UNION SELECT media_type||':'||media_id FROM list_items WHERE user_id=? AND profile_id=? UNION SELECT media_type||':'||media_id FROM pick_dismissals WHERE profile_id=?`, user.id, user.profile_id, user.id, user.profile_id, user.profile_id)).map(item => item.k));
      items = items.filter(item => !titleKeys(item.facts).some(key => gone.has(key)));
    }
    const rested = clock() - Date.parse(row.refreshed_at ?? 0) > 10 * 60000;
    return { row, items, stale: !row.day || row.day !== day || changed || rested && (!items.length || row.pending > 0) };
  };
  async function refresh(user, day) {
    const deadline = Date.now() + budgetMs;
    const before = await read(user, day);
    if (!before.stale) return before;
    const candidates = await titles.pool(user, deadline);
    const { signals, seen, pending } = await titles.history(user, { day, offered: candidates, deadline });
    const same = before.row.day === day && before.row.current === before.row.signature && before.items.length;
    // Learning about older history can wait for tomorrow's picks; today's stay as they are.
    const items = same ? before.items : rankTitles({
      candidates, history: signals, day, seed: user.profile_id, limit: PICKS,
      exclude: new Set([...seen].flatMap(([key, facts]) => [key, ...(facts ? titleKeys(facts) : [])])),
    }).map(view);
    await db.run('INSERT INTO profile_picks(profile_id,day,signature,picks_json,pending,refreshed_at) VALUES(?,?,?,?,?,?) ON CONFLICT(profile_id) DO UPDATE SET day=excluded.day,signature=excluded.signature,picks_json=excluded.picks_json,pending=excluded.pending,refreshed_at=excluded.refreshed_at',
      user.profile_id, day, before.row.current, JSON.stringify(items), pending, new Date(clock()).toISOString());
    return { items, stale: false };
  }
  const present = (day, { items, stale }) => ({ day, stale, items });
  app.get('/api/picks', async (req, res) => {
    const day = viewerDay(req.query.day, clock());
    res.json(present(day, await read(req.user, day)));
  });
  const refreshOnce = (user, day) => {
    const key = JSON.stringify([user.id, user.profile_id, day]);
    if (!running.has(key)) running.set(key, refresh(user, day).finally(() => running.delete(key)));
    return running.get(key);
  };
  app.post('/api/picks/refresh', async (req, res) => {
    const day = viewerDay(req.body?.day, clock());
    res.json(present(day, await refreshOnce(req.user, day)));
  });
  const target = z.object({ type: z.enum(['movie', 'series']), id: z.string().trim().min(1).max(512) });
  app.put('/api/picks/dismissals/:type/:id', async (req, res) => {
    const { type, id } = target.parse(req.params);
    await db.run('INSERT INTO pick_dismissals(profile_id,media_type,media_id,created_at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING', req.user.profile_id, type, id, new Date(clock()).toISOString());
    res.sendStatus(204);
  });
  app.delete('/api/picks/dismissals/:type/:id', async (req, res) => {
    const { type, id } = target.parse(req.params);
    await db.run('DELETE FROM pick_dismissals WHERE profile_id=? AND media_type=? AND media_id=?', req.user.profile_id, type, id);
    res.sendStatus(204);
  });
  return { refresh: refreshOnce };
}
