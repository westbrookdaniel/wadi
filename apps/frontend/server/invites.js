import { randomBytes, randomUUID } from 'node:crypto';
import { inviteInput } from '../shared/invites.js';
import { authClientIp, limitKey, rateLimiter } from './auth-throttle.js';

const fail = (status, message, code) => { throw Object.assign(new Error(message), { status, code }); };
// Unknown, used-up, expired and turned-off codes must stay indistinguishable: always answer with this.
const invalid = () => fail(400, 'You need a working invite to join. Ask for a new link.', 'INVITE_INVALID');

// 80 random bits, without the letters that look like numbers.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const newCode = () => [...randomBytes(16)].map(byte => ALPHABET[byte % 32]).join('');
/** Accepts a whole link or a typed code, in any case and with or without the dashes. */
const readCode = value => typeof value !== 'string' || value.length > 2048 ? ''
  : value.split('/invite/').at(-1).split(/[?#/]/)[0].toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');

const allows = (invite, email) => !invite.allowed || JSON.parse(invite.allowed)
  .some(entry => entry === (entry.startsWith('@') ? email.slice(email.lastIndexOf('@')) : email));
const SELECT = `SELECT invites.*,users.role AS inviter_role,COALESCE(
  (SELECT name FROM profiles WHERE id=invites.profile_id),
  (SELECT name FROM profiles WHERE user_id=invites.user_id ORDER BY created_at LIMIT 1)) AS inviter
  FROM invites JOIN users ON users.id=invites.user_id`;
const status = invite => invite.max_joins !== null && invite.joined >= invite.max_joins ? 'used_up'
  : invite.expires_at && Date.parse(invite.expires_at) <= Date.now() ? 'ended' : 'active';
// Someone who is no longer an admin cannot turn their links off, so those stop too.
const works = invite => invite && status(invite) === 'active' && invite.inviter_role === 'admin';
const checkEmail = (invite, email) => {
  if (!allows(invite, email)) fail(400, 'This invite is for a different email. Use the one that was invited.', 'INVITE_EMAIL');
};

/** A new account needs a working invite. Only the first account of an empty database does not, and it becomes the admin. */
export function addInvites(app, { db, publicOrigin }) {
  const limit = rateLimiter(db, { scope: 'invite' });
  const hasAccounts = async tx => Boolean(await tx.get('SELECT 1 FROM users LIMIT 1'));
  const find = async (req, res, value) => {
    await limit(res, [[limitKey('ip', authClientIp(req), 'invite'), 60, 900]], 'invite checks');
    const invite = await db.get(`${SELECT} WHERE invites.code=?`, readCode(value));
    return works(invite) ? invite : invalid();
  };

  app.get('/api/auth/signup', async (_req, res) => res.json({ invite_required: await hasAccounts(db) }));
  app.post('/api/auth/invite', async (req, res) => {
    const { inviter } = await find(req, res, req.body?.code);
    // "Main" is the name Wadi gives a first profile. A name that holds an email address is never shown.
    res.json({ invited_by: inviter && inviter !== 'Main' && !inviter.includes('@') ? inviter : null });
  });

  return {
    /** Before an email code is sent: the invite's id, null for the first account, or an error. */
    async check(req, res, email) {
      if (!await hasAccounts(db)) return null;
      const invite = await find(req, res, req.body.invite);
      checkEmail(invite, email);
      return invite.id;
    },
    /** While the account is made, in the same transaction: takes a place and gives the account's role, or an error. */
    async admit(tx, inviteId, email) {
      if (!inviteId) {
        // Nobody else can add an account until this one is saved, so only one can be the first.
        await tx.run('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
        return await hasAccounts(tx) ? invalid() : 'admin';
      }
      // The lock makes simultaneous sign-ups wait their turn.
      const invite = await tx.get(`${SELECT} WHERE invites.id=? FOR UPDATE OF invites`, inviteId);
      if (!works(invite)) invalid();
      checkEmail(invite, email);
      await tx.run('UPDATE invites SET joined=joined+1 WHERE id=?', inviteId);
      return 'member';
    },
    /** Everything here is behind requireAdmin. */
    addManagement() {
      const view = invite => ({
        id: invite.id, url: `${publicOrigin}/invite/${invite.code.match(/.{4}/g).join('-')}`, allowed: invite.allowed && JSON.parse(invite.allowed),
        max_joins: invite.max_joins, joined: invite.joined, status: status(invite), created_at: invite.created_at, expires_at: invite.expires_at,
      });
      app.get('/api/admin/invites', async (req, res) => res.json({ items: (await db.all('SELECT * FROM invites WHERE user_id=? ORDER BY created_at DESC,id', req.user.id)).map(view) }));
      app.post('/api/admin/invites', async (req, res) => {
        const input = inviteInput.parse(req.body);
        const invite = await db.get('INSERT INTO invites(id,code,user_id,profile_id,allowed,max_joins,expires_at) VALUES(?,?,?,?,?,?,?) RETURNING *', randomUUID(), newCode(), req.user.id, req.user.profile_id,
          input.allowed && JSON.stringify([...new Set(input.allowed)]), input.max_joins, input.expires_in_days && new Date(Date.now() + input.expires_in_days * 86400000).toISOString());
        res.status(201).json(view(invite));
      });
      // Turning an invite off removes it. Anyone midway through verifying is refused when their account would be made.
      app.delete('/api/admin/invites/:id', async (req, res) => {
        await db.run('DELETE FROM invites WHERE id=? AND user_id=?', req.params.id, req.user.id);
        res.sendStatus(204);
      });
    },
  };
}
