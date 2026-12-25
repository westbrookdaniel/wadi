import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { ignoreExpected } from './log.js';

// Only the Vercel ingress may supply this header. Other deployments use the peer
// address (never arbitrary X-Forwarded-For). IPv6 privacy addresses share a /64.
export function authClientIp(req, vercel = Boolean(process.env.VERCEL)) {
  const forwarded = vercel ? req.headers['x-vercel-forwarded-for'] : undefined;
  let ip = typeof forwarded === 'string' && isIP(forwarded) ? forwarded : req.socket.remoteAddress || 'unknown';
  if (ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4) ip = ip.slice(7);
  if (isIP(ip) === 6) {
    const normalized = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
    const [left, right = ''] = normalized.split('::');
    const start = left ? left.split(':') : [], end = right ? right.split(':') : [];
    ip = [...start, ...Array(8 - start.length - end.length).fill('0'), ...end].slice(0, 4).join(':') + '::/64';
  }
  return ip;
}
export const limitKey = (kind, value, scope = 'auth') => `${scope}:${kind}:${createHash('sha256').update(value).digest('hex')}`;
const KNOWN_DAYS = 30;
/**
 * Networks where an account was signed in lately. Strangers can use up the limits an email has everywhere, so those do not
 * apply here. Only a hash of the email and network together is kept, and only signing in or renewing a session writes one.
 */
export function knownNetworks(db, { clock = Date.now } = {}) {
  const keyOf = (req, email) => limitKey('known', `${email.toLowerCase()} ${authClientIp(req)}`, 'network');
  const at = (days = 0) => new Date(clock() + days * 86400000).toISOString();
  return {
    has: async (req, email) => Boolean(await db.get('SELECT 1 FROM integration_rate_limits WHERE key=? AND expires_at>?', keyOf(req, email), at())),
    /** Whoever asks is signed in by now, so failing here does not fail that. */
    async remember(req, email) {
      try {
        await db.run("DELETE FROM integration_rate_limits WHERE key LIKE 'network:%' AND expires_at<=?", at());
        await db.run('INSERT INTO integration_rate_limits(key,count,expires_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET expires_at=excluded.expires_at', keyOf(req, email), at(KNOWN_DAYS));
      } catch (error) { ignoreExpected(error); }
    },
  };
}
/** For signing in and up, before any password is hashed. */
export function authThrottle(db, known, options) {
  // An email's rows stay an hour, so one network can hold about 300 of them.
  const strangers = rateLimiter(db, { capacity: 50000, ...options });
  // Room of their own, so strangers who fill theirs shut nobody out here.
  const regulars = rateLimiter(db, { ...options, scope: 'known' });
  return async (req, res, email) => {
    const address = email.toLowerCase(), ip = authClientIp(req), regular = await known.has(req, address), scope = regular ? 'known' : 'auth';
    await (regular ? regulars : strangers)(res, [
      [limitKey('ip', ip, scope), 60, 900],
      [limitKey('from', `${address} ${ip}`, scope), 10, 900],
      // Slows guessing from many networks. It takes ten of them to fill, and then only shuts out networks that are new.
      ...(regular ? [] : [[limitKey('email', address, scope), 100, 3600]]),
    ], 'sign-in attempts');
  };
}
/** How often a code may be sent to an email. The last is above what one network may ask for, so a stranger on another one cannot use it all up. */
export function codeLimits(scope, email, ip, { perNetwork, regular }) {
  const key = (kind, ...values) => limitKey(kind, values.join(' '), scope);
  return [
    [key('ip', ip), perNetwork, 3600],
    [key('again', email, ip), 1, 60],
    [key('from', email, ip), 5, 3600],
    ...(regular ? [] : [[key('email', email), 15, 3600]]),
  ];
}
/**
 * Admits a request only if every [key, count, seconds] limit has room, then counts it against all of them.
 * Each scope has its own capacity, so filling one cannot shut another.
 */
export function rateLimiter(db, { clock = Date.now, capacity = 10000, scope = 'auth' } = {}) {
  return async (res, limits, what) => {
    const time = clock(), now = new Date(time).toISOString();
    const retry = await db.transaction(async tx => {
      // Shared across warm instances. No hash, email or network operation under this lock.
      await tx.run('SELECT pg_advisory_xact_lock(hashtext(?))', `wadi:${scope}-throttle`);
      await tx.run('DELETE FROM integration_rate_limits WHERE key LIKE ? AND expires_at<=?', `${scope}:%`, now);
      const rows = [];
      for (const [id] of limits) rows.push(await tx.get('SELECT count,expires_at FROM integration_rate_limits WHERE key=?', id));
      let retryAfter = 0;
      for (let i = 0; i < limits.length; i++) {
        if (rows[i]?.count >= limits[i][1]) retryAfter = Math.max(retryAfter, Math.ceil((Date.parse(rows[i].expires_at) - time) / 1000));
      }
      // Bound attacker-controlled cardinality; fail closed until space expires.
      const size = await tx.get('SELECT count(*) AS count FROM integration_rate_limits WHERE key LIKE ?', `${scope}:%`);
      if (Number(size.count) + rows.filter(row => !row).length > capacity) retryAfter = Math.max(retryAfter, 60);
      if (retryAfter) return retryAfter;
      for (const [id, , seconds] of limits) {
        await tx.run('INSERT INTO integration_rate_limits(key,count,expires_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=integration_rate_limits.count+1', id, new Date(time + seconds * 1000).toISOString());
      }
      return 0;
    });
    if (retry) {
      res.set('Retry-After', String(retry));
      throw Object.assign(new Error(`Too many ${what}. Try again in ${retry} seconds.`), { status: 429 });
    }
  };
}
