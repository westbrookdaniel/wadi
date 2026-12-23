// A loopback video host that can misbehave the way real ones do. Test use only; never packaged.
import { createServer } from 'node:http';
import { open, stat } from 'node:fs/promises';

const writable = res => new Promise(resolve => {
  if (res.destroyed) { resolve(); return; }
  const done = () => { res.off('drain', done); res.off('close', done); resolve(); };
  res.on('drain', done); res.on('close', done);
});

/**
 * Serves `files` ({ name: path }) and applies `rules[name]` to it:
 *   status       answer every request with this HTTP status
 *   expireAfter  answer normally this many times, then with `expiredStatus` (410)
 *   dropAt       cut the connection at this file offset, `dropTimes` times (default 1), then follow `afterDrop`
 *   stallAt      stop sending at this file offset, `stallTimes` times (default 1), leaving the connection open
 *   noRange      ignore Range and always send the whole file
 *   html         answer 200 with a web page instead of video
 *   rate         bytes per second
 *   answer       (req, res, name) => void, to take over completely
 */
export async function createProvider(files) {
  const rules = {}, requests = [];
  const server = createServer(async (req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.slice(1), rule = rules[name] ?? {};
    const seen = requests.filter(request => request.name === name).length;
    requests.push({ name, range: req.headers.range ?? null, headers: req.headers, at: Date.now() });
    if (rule.answer) { await rule.answer(req, res, name); return; }
    if (!files[name]) { res.writeHead(404).end(); return; }
    if (rule.status) { res.writeHead(rule.status).end('unavailable'); return; }
    if (rule.expireAfter !== undefined && seen >= rule.expireAfter) { res.writeHead(rule.expiredStatus ?? 410).end('expired'); return; }
    if (rule.html) { res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Sign in</title>'); return; }
    const { size } = await stat(files[name]);
    const range = rule.noRange ? null : /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    let at = range ? Number(range[1]) : 0;
    const from = at;
    const end = range?.[2] ? Math.min(size, Number(range[2]) + 1) : size;
    if (at >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end(); return; }
    res.writeHead(range ? 206 : 200, { 'Content-Type': 'application/octet-stream', 'Content-Length': end - at,
      ...(rule.noRange ? {} : { 'Accept-Ranges': 'bytes' }), ...(range ? { 'Content-Range': `bytes ${at}-${end - 1}/${size}` } : {}) });
    const file = await open(files[name]);
    try {
      while (at < end && !res.destroyed) {
        let length = Math.min(rule.rate ? Math.max(1024, Math.floor(rule.rate / 20)) : 256 * 1024, end - at);
        for (const [offset, times] of [['dropAt', 'dropTimes'], ['stallAt', 'stallTimes']]) {
          const limit = rule[offset];
          if (limit === undefined || (rule[times] ?? 1) <= 0 || from > limit || at + length <= limit) continue;
          if (at < limit) { length = limit - at; continue; }
          rule[times] = (rule[times] ?? 1) - 1;
          if (offset === 'dropAt') { if (rule.afterDrop) rules[name] = rule.afterDrop; res.destroy(); return; }
          if (!res.destroyed) await new Promise(resolve => res.once('close', resolve));
          return;
        }
        const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, at);
        if (!bytesRead) break;
        at += bytesRead;
        if (!res.write(buffer.subarray(0, bytesRead))) await writable(res);
        if (rule.rate) await new Promise(resolve => setTimeout(resolve, 50));
      }
      res.end();
    } catch { res.destroy(); }
    finally { await file.close(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin, rules, requests,
    url: name => `${origin}/${name}?token=secret-token`,
    close: async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); },
  };
}
