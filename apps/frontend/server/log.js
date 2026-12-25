// Server faults and slow requests, one JSON line each. Only what is picked here is ever written: an error can also
// carry the request's body, the row a query was about, or a link with someone's key in it.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';

const current = new AsyncLocalStorage();
const write = (level, line) => console[level](JSON.stringify({ time: new Date().toISOString(), level, ...line }));
// The pattern (`/api/lists/:id`), never the address. Null when it failed before a route was found.
const about = (request, status) => request && { request_id: request.id, method: request.method, route: request.route ? String([request.route.path].flat()[0]) : null, status, ms: Math.round(performance.now() - request.started) };

// Postgres names only tables, columns and constraints in these. In others it quotes the value it was given.
const NAMES_ONLY = /^(?:08|23|40|42|53|55|57|58|XX)/;
function messageOf(error) {
  if (typeof error?.message !== 'string') return undefined;
  if (error.severity && NAMES_ONLY.test(error.code)) return error.message.slice(0, 300);
  // JSON.parse repeats its input.
  if (error instanceof SyntaxError) return 'Not shown: it may repeat what was read';
  // A huge one is cut first, between words, so half a secret isn't left over.
  const text = error.message.length > 2000 ? error.message.slice(0, 2000).replace(/\S*$/, '') : error.message;
  return text.replace(/".*(?:"|$)/s, '"…"').replace(/\bReceived\b.*/s, 'Received …')
    .replace(/\b[a-z][\w+.-]*:\/\/\S+/gi, '[link]').replace(/[^\s@]+@[^\s@]+/g, '[email]')
    .replace(/(?=[\w-]*\d)[\w-]{16,}|[\w-]{40,}|[A-Z-]{16,}/g, '[secret]').replace(/\d{6,}/g, '[number]').slice(0, 300);
}
/** Where it happened, without the message that a stack begins with. */
const framesOf = error => typeof error?.stack !== 'string' ? undefined
  : error.stack.replace(String(error.message), () => '').split('\n').filter(line => /^\s+at .*(?::\d+:\d+\)?|\(<anonymous>\)|\(native\))$/.test(line)).map(line => line.trim()).join('\n');
// `TypeError`; `42P01`, `ECONNREFUSED`, `CERT_HAS_EXPIRED` or a short number. Anything else could be someone's code.
const nameOf = ({ name }) => /^(?:error|[A-Za-z]{0,40}(?:Error|Exception))$/.test(name) ? name : undefined;
const codeOf = code => /^(?:[0-9A-Z]{5}|E[A-Z]{2,15}|[A-Z]{1,20}(?:_[A-Z0-9]{1,20}){1,6}|\d{1,4})$/.test(code) ? String(code) : undefined;

/**
 * `request` is the one being answered, unless the fault belongs to none.
 * @param {any} error
 * @param {{ event?: string, status?: number, request?: any }} [options]
 */
export function logFault(error, { event = 'request failed', status, request = current.getStore() } = {}) {
  write('error', { event, ...about(request, status), error: { name: nameOf(error ?? {}), code: codeOf(error?.code ?? error?.cause?.code), message: messageOf(error), stack: framesOf(error) } });
}
/** For `.catch()` where going on without an answer is fine. Addons fail (they have a status) and rows lose their owner (23503) every day; anything else is a fault. */
export function ignoreExpected(error) {
  if (!error?.status && error?.code !== '23503') logFault(error, { event: 'carried on after a fault' });
  return null;
}

/** Gives a request the ID that its log lines and its answer share. */
export function beginRequest(req, res) {
  req.id = randomBytes(6).toString('hex');
  req.started = performance.now();
  res.setHeader('X-Request-Id', req.id);
  return req.id;
}
export function trackRequests({ slowMs = 3000, quietMs = 60000 } = {}) {
  const told = new Map();
  return (req, res, next) => {
    beginRequest(req, res);
    res.on('close', () => {
      const line = about(req, res.statusCode), key = `${line.method} ${line.route}`, now = performance.now();
      // Once a minute for a route, or one dead addon would write a line for every title someone opens.
      if (line.ms < slowMs || now - (told.get(key) ?? -Infinity) < quietMs) return;
      told.set(key, now);
      write('warn', { event: 'slow request', ...line });
    });
    current.run(req, next);
  };
}
