import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
export const digest = value => createHash('sha256').update(value).digest('hex');
export const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
export const refuseCode = () => fail(400, 'That code is invalid or expired. Request a new code if needed.');

export const challengeInput = z.string().regex(/^[A-Za-z0-9_-]{43}$/), codeInput = z.string().regex(/^\d{8}$/);
/** Held by the page that asked, so a code only works there. */
export const newChallenge = () => randomBytes(32).toString('base64url');
export const newCode = () => String(randomInt(0, 100000000)).padStart(8, '0');
export const codeExpiry = () => new Date(Date.now() + 15 * 60000).toISOString();

/** Whether the code behind this hash is the right one. A wrong one uses up a try. Lock the row first. */
export async function checkCode(tx, table, pending, hash) {
  if (!pending || Date.parse(pending.expires_at) <= Date.now() || pending.attempts >= 5) return false;
  if (timingSafeEqual(Buffer.from(pending.code_hash, 'hex'), Buffer.from(hash, 'hex'))) return true;
  await tx.run(`UPDATE ${table} SET attempts=attempts+1 WHERE id=?`, pending.id);
  return false;
}

export async function sendMail({ to, subject, text }) {
  if (!process.env.RESEND_API_KEY) fail(503, 'Email is temporarily unavailable.');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.EMAIL_FROM || 'Wadi <noreply@watchwadi.com>', to: [to], subject, text }),
  });
  // The code is for the log; only the message is shown.
  if (!response.ok) throw Object.assign(new Error('Could not send the email. Please try again later.'), { status: 503, code: `RESEND_${response.status}` });
}
