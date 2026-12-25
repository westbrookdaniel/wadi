import { logFault } from './log.js';

/** Whether the database answers in time. However often this is asked, the database is asked once in `keepMs`, and never twice at once. */
export function databaseCheck(db, { timeoutMs = 2000, keepMs = 5000 } = {}) {
  let last = { ok: false, until: 0 }, asking = null;
  const ask = async () => {
    const ok = await db.get('SELECT 1').then(() => true, error => { logFault(error, { event: 'health check failed' }); return false; });
    last = { ok, until: Date.now() + keepMs };
    asking = null;
    return ok;
  };
  return async () => {
    if (Date.now() < last.until) return last.ok;
    let timer;
    const late = new Promise(resolve => { timer = setTimeout(resolve, timeoutMs, false); });
    try { return await Promise.race([asking ??= ask(), late]); }
    finally { clearTimeout(timer); }
  };
}
