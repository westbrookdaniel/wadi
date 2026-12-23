import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { challengeInput, checkCode, codeExpiry, codeInput, digest, fail, newChallenge, newCode, refuseCode, sendMail } from './email-codes.js';
export const sendVerificationEmail = ({ email, code }) => sendMail({ to: email, subject: 'Verify your Wadi email', text: `Your Wadi verification code is ${code}.\n\nEnter it in Wadi to finish signing in. This code expires in 15 minutes.\n\nIf you did not request this, ignore this email. Do not share the code with anyone.` });
export function emailVerification({ app, db, session, invites, sendEmail = sendVerificationEmail }) {
  async function begin(req, { email, passwordHash, userId = null, inviteId = null }) {
    const id = newChallenge(), code = newCode();
    const now = new Date().toISOString(), expires = codeExpiry();
    const ip = process.env.VERCEL ? req.headers['x-vercel-forwarded-for'] || req.socket.remoteAddress : req.socket.remoteAddress;
    const limitKey = digest(String(ip));
    await db.transaction(async tx => {
      await tx.run('DELETE FROM email_send_limits WHERE expires_at<?', now);
      const limit = await tx.get('INSERT INTO email_send_limits(key,count,expires_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=email_send_limits.count+1 RETURNING count', limitKey, new Date(Date.now()+3600000).toISOString());
      if (limit.count > 10) fail(429, 'Too many verification requests. Please try again in an hour.');
      await tx.run('SELECT pg_advisory_xact_lock(hashtext(?))', email);
      const previous = await tx.get('SELECT sent_at FROM email_verifications WHERE email=?', email);
      if (previous && Date.parse(previous.sent_at) > Date.now()-60000) fail(429, 'Please wait one minute before requesting another code.');
      await tx.run('DELETE FROM email_verifications WHERE expires_at<?', now);
      await tx.run('INSERT INTO email_verifications(id,email,password_hash,user_id,invite_id,code_hash,expires_at,sent_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET id=excluded.id,password_hash=excluded.password_hash,user_id=excluded.user_id,invite_id=excluded.invite_id,code_hash=excluded.code_hash,attempts=0,expires_at=excluded.expires_at,sent_at=excluded.sent_at', digest(id), email, passwordHash, userId, inviteId, digest(id+code), expires, now);
    });
    try { await sendEmail({ email, code }); }
    catch (error) { await db.run('DELETE FROM email_verifications WHERE id=?', digest(id)); throw error; }
    return { verification_required: true, challenge: id, email };
  }
  app.post('/api/auth/verify-email', async (req, res) => {
    const input = z.object({ challenge: challengeInput, code: codeInput }).parse(req.body);
    const user = await db.transaction(async tx => {
      const pending = await tx.get('SELECT * FROM email_verifications WHERE id=? FOR UPDATE', digest(input.challenge));
      if (!await checkCode(tx, 'email_verifications', pending, digest(input.challenge+input.code))) return null;
      await tx.run('DELETE FROM email_verifications WHERE id=?', pending.id);
      const now = new Date().toISOString();
      if (pending.user_id) {
        return tx.get('UPDATE users SET email_verified_at=? WHERE id=? AND password_hash=? RETURNING *', now, pending.user_id, pending.password_hash);
      }
      const role = await invites.admit(tx, pending.invite_id, pending.email);
      const created = await tx.get('INSERT INTO users(id,email,password_hash,email_verified_at,role) VALUES(?,?,?,?,?) ON CONFLICT(email) DO NOTHING RETURNING *', randomUUID(), pending.email, pending.password_hash, now, role);
      // Undoes the transaction, so the invite keeps its place.
      if (!created) refuseCode();
      return created;
    });
    if (!user) refuseCode();
    await session(user, res);
  });
  return { begin };
}
