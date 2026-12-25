import { waitUntil } from '@vercel/functions';
import { z } from 'zod';
import { authClientIp, limitKey, rateLimiter } from './auth-throttle.js';
import { challengeInput, checkCode, codeExpiry, codeInput, digest, newChallenge, newCode, refuseCode, sendMail } from './email-codes.js';
import { logFault } from './log.js';

const sendResetCode = ({ email, code }) => sendMail({ to: email, subject: 'Reset your Wadi password', text: `Your Wadi password reset code is ${code}.\n\nEnter it in Wadi to choose a new password. This code expires in 15 minutes.\n\nIf you did not request this, ignore this email. Your password has not changed. Do not share the code with anyone.` });
const sendPasswordChanged = ({ email }) => sendMail({ to: email, subject: 'Your Wadi password was changed', text: 'Your Wadi password was just changed with a code sent to this email. All your other devices were signed out, and API keys and connected apps no longer have access.\n\nIf this was not you, choose "Forgot?" on the Wadi log in page to set a new one, and check who can read your email.' });

/**
 * Sets a new password and ends all access gained with the old one, except the session that asked.
 * Lock the account first. Anything that grants access locks it too, so nothing can slip in between.
 */
export async function changePassword(tx, userId, passwordHash, keepTokenHash = '') {
  await tx.run('UPDATE users SET password_hash=? WHERE id=?', passwordHash, userId);
  await tx.run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', userId, keepTokenHash);
  await tx.run('DELETE FROM desktop_codes WHERE user_id=?', userId);
  await tx.run('DELETE FROM integration_grants WHERE user_id=?', userId);
  await tx.run('DELETE FROM password_resets WHERE user_id=?', userId);
  // One being used right now is skipped rather than waited for: it checks the password again and is refused.
  await tx.run('DELETE FROM email_verifications WHERE id IN (SELECT id FROM email_verifications WHERE user_id=? FOR UPDATE SKIP LOCKED)', userId);
}

/** Runs after the answer has gone out, so neither its time nor its failure can show in it. */
const afterwards = send => waitUntil(Promise.resolve().then(send).catch(error => logFault(error, { event: 'password email not sent' })));

export function passwordReset({ app, db, session, hash, sendCode = sendResetCode, sendChanged = sendPasswordChanged }) {
  const limit = rateLimiter(db, { scope: 'reset' });
  const key = (kind, ...values) => limitKey(kind, values.join(' '), 'reset');
  const emailInput = z.email().transform(value => value.toLowerCase());

  // Everything up to the answer is the same whether or not the account exists, including the limits and the saved row.
  app.post('/api/auth/password-reset', async (req, res) => {
    // Sending again from the same page passes its challenge back, which replaces that page's code and nobody else's.
    const { email, challenge = newChallenge() } = z.object({ email: emailInput, challenge: challengeInput.optional() }).parse(req.body);
    const ip = authClientIp(req);
    await limit(res, [
      [key('ip', ip), 20, 3600],
      [key('again', email, ip), 1, 60],
      [key('from', email, ip), 5, 3600],
      // Above what one network may ask for, so a stranger on another one cannot use it all up.
      [key('email', email), 15, 3600],
    ], 'password reset requests');
    const user = await db.get('SELECT id,email FROM users WHERE email=?', email);
    const code = newCode();
    await db.run('DELETE FROM password_resets WHERE expires_at<?', new Date().toISOString());
    await db.run('INSERT INTO password_resets(id,user_id,code_hash,expires_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET user_id=excluded.user_id,code_hash=excluded.code_hash,attempts=0,expires_at=excluded.expires_at',
      digest(challenge), user?.id ?? null, digest(challenge + email + code), codeExpiry());
    res.status(202).json({ challenge });
    if (user) afterwards(() => sendCode({ email: user.email, code }));
  });

  app.post('/api/auth/password-reset/confirm', async (req, res) => {
    const input = z.object({ email: emailInput, challenge: challengeInput, code: codeInput, password: z.string().min(8).max(1024) }).parse(req.body);
    const ip = authClientIp(req);
    await limit(res, [[key('try-ip', ip), 30, 900], [key('try', input.email, ip), 15, 900]], 'password reset attempts');
    const user = await db.transaction(async tx => {
      const id = digest(input.challenge);
      // The account before the code, the order every password change takes them in.
      const account = await tx.get('SELECT id FROM users WHERE id=(SELECT user_id FROM password_resets WHERE id=?) FOR NO KEY UPDATE', id);
      const pending = await tx.get('SELECT * FROM password_resets WHERE id=? FOR UPDATE', id);
      if (!await checkCode(tx, 'password_resets', pending, digest(input.challenge + input.email + input.code)) || !account || pending.user_id !== account.id) return null;
      await changePassword(tx, account.id, await hash(input.password));
      // The code proved the email.
      return tx.get('UPDATE users SET email_verified_at=COALESCE(email_verified_at,?) WHERE id=? RETURNING *', new Date().toISOString(), account.id);
    });
    if (!user) refuseCode();
    afterwards(() => sendChanged({ email: user.email }));
    await session(user, res);
  });
}
