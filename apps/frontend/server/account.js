import { hash, verify } from '@node-rs/argon2';
import { z } from 'zod';
import { changePassword } from './password.js';
import { pruneSchedule } from './schedule.js';
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
/** A list a part at a time: a host may refuse to pass on a large answer in one piece. */
function sendInParts(res, data) {
  res.type('json');
  Object.entries(data).forEach(([key, value], index) => {
    res.write(`${index ? ',' : '{'}${JSON.stringify(key)}:${Array.isArray(value) ? '[' : JSON.stringify(value)}`);
    if (!Array.isArray(value)) return;
    for (let from = 0; from < value.length; from += 500) res.write(`${from ? ',' : ''}${JSON.stringify(value.slice(from, from + 500)).slice(1, -1)}`);
    res.write(']');
  });
  res.end('}');
}
export function addAccountRoutes(app, db) {
  app.post('/api/account/password', async (req, res) => {
    const input = z.object({ currentPassword: z.string().min(1).max(1024), newPassword: z.string().min(8).max(1024) }).parse(req.body);
    await db.transaction(async tx => {
      const user = await tx.get('SELECT password_hash FROM users WHERE id=? FOR UPDATE', req.user.id);
      if (!user || !await verify(user.password_hash, input.currentPassword)) fail(400, 'Current password is incorrect.');
      await changePassword(tx, req.user.id, await hash(input.newPassword), req.tokenHash);
    });
    res.json({ ok: true });
  });
  app.get('/api/account/export', async (req, res) => {
    const data = await db.transaction(async tx => {
      await tx.run('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      const result = { version: 1, exported_at: new Date().toISOString(), account: await tx.get('SELECT id,email,created_at,introdb_enabled FROM users WHERE id=?', req.user.id) };
      for (const table of ['profiles','addons','lists','list_items','watch_states','user_settings','channels']) result[table] = await tx.all(`SELECT * FROM ${table} WHERE user_id=?`, req.user.id);
      result.integrations = await tx.all('SELECT id,kind,name,profile_id,scopes,created_at,expires_at,last_used_at FROM integration_grants WHERE user_id=?', req.user.id);
      // Like the integrations above, without the code that gives access.
      result.invites = await tx.all('SELECT id,profile_id,allowed,max_joins,joined,created_at,expires_at FROM invites WHERE user_id=?', req.user.id);
      result.player_settings = await tx.all('SELECT player_settings.* FROM player_settings JOIN profiles ON profiles.id=player_settings.profile_id WHERE profiles.user_id=?', req.user.id);
      for (const table of ['profile_picks','pick_dismissals','new_episodes_opened','cleared_episodes']) result[table] = await tx.all(`SELECT ${table}.* FROM ${table} JOIN profiles ON profiles.id=${table}.profile_id WHERE profiles.user_id=?`, req.user.id);
      // The episodes of a saved show are its addon's to tell, and many times larger than everything else.
      for (const item of result.list_items) if (item.meta_json?.includes('"videos"')) item.meta_json = JSON.stringify({ ...JSON.parse(item.meta_json), videos: undefined });
      // Where channels that play in order have got to. The rest of a timetable is made again.
      result.channel_places = (await tx.all("SELECT channel_id,schedule_json FROM channel_schedules JOIN channels ON channels.id=channel_id WHERE user_id=? AND kind='own'", req.user.id)).map(row => {
        const { schedule, hold } = JSON.parse(row.schedule_json);
        return { channel_id: row.channel_id, aired: (hold ? schedule : pruneSchedule(schedule, Date.now() / 1000)).aired };
      }).filter(({ aired }) => Object.keys(aired).length);
      return result;
    });
    sendInParts(res, data);
  });
  app.delete('/api/account', async (req, res) => {
    const input = z.object({ email: z.email().transform(value => value.trim().toLowerCase()), password: z.string().min(1).max(1024) }).parse(req.body);
    await db.transaction(async tx => {
      const user = await tx.get('SELECT email,password_hash FROM users WHERE id=? FOR UPDATE', req.user.id);
      if (!user || user.email !== input.email) fail(400, 'Enter your account email to confirm.');
      if (!await verify(user.password_hash, input.password)) fail(400, 'Password is incorrect.');
      await tx.run('DELETE FROM users WHERE id=?', req.user.id);
    });
    res.json({ ok: true });
  });
}
