// Loopback host for generated clips, standing in for a provider. It can refuse other sites, ignore byte ranges, drop, stall and go away.
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, join } from 'node:path';

const types = { mp4: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', m3u8: 'application/vnd.apple.mpegurl', ts: 'video/mp2t', avi: 'video/x-msvideo' };

/** Addresses are /<options>/<file>, where options are joined by dashes: cors, norange. */
export async function startMediaServer(directory) {
  const state = { down: false, stall: false, status: 0, bytesPerSecond: 0, latency: 0, open: 0, peak: 0, requests: 0, bytes: 0 };
  const sockets = new Set();
  const server = createServer(async (req, res) => {
    const [, options, file] = new URL(req.url, 'http://media').pathname.split('/');
    if (state.down) { req.socket.destroy(); return; }
    res.setMaxListeners(0);
    state.requests++; state.open++; state.peak = Math.max(state.peak, state.open);
    res.on('close', () => { state.open--; });
    if (options.includes('cors')) { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length'); }
    // Safari asks first before it sends a byte range to another site.
    if (req.method === 'OPTIONS') { res.setHeader('Access-Control-Allow-Headers', 'Range'); res.writeHead(options.includes('cors') ? 204 : 405); res.end(); return; }
    if (state.latency) await new Promise(done => setTimeout(done, state.latency));
    if (state.status) { res.writeHead(state.status); res.end(); return; }
    if (options.includes('page')) { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><title>Sign in</title>'); return; }
    const path = join(directory, basename(file ?? ''));
    const info = await stat(path).catch(() => null);
    if (!info) { res.writeHead(404); res.end(); return; }
    const range = options.includes('norange') ? null : /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    const start = range ? Number(range[1]) : 0, end = range?.[2] ? Math.min(info.size - 1, Number(range[2])) : info.size - 1;
    if (start >= info.size) { res.writeHead(416, { 'Content-Range': `bytes */${info.size}` }); res.end(); return; }
    res.writeHead(range ? 206 : 200, { 'Content-Type': types[path.split('.').pop()] ?? 'application/octet-stream', 'Content-Length': end - start + 1, ...(range ? { 'Content-Range': `bytes ${start}-${end}/${info.size}`, 'Accept-Ranges': 'bytes' } : {}) });
    const body = createReadStream(path, { start, end });
    res.on('close', () => body.destroy());
    const began = Date.now(); let sent = 0;
    try { for await (const chunk of body) {
      while (state.stall && !res.destroyed) await new Promise(done => setTimeout(done, 50));
      if (res.destroyed) return;
      sent += chunk.length; state.bytes += chunk.length;
      if (!res.write(chunk)) await new Promise(done => { res.once('drain', done); if (res.destroyed) done(); else res.once('close', done); });
      const early = state.bytesPerSecond ? sent / state.bytesPerSecond * 1000 - (Date.now() - began) : 0;
      if (early > 5) await new Promise(done => setTimeout(done, early));
    } } catch { /* The browser hung up partway through a read. */ }
    res.end();
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return {
    state,
    url: (options, file) => `http://127.0.0.1:${server.address().port}/${options}/${file}?token=synthetic-only`,
    /** Cuts every connection. With `down`, new ones fail as well. */
    drop(down = false) { state.down = down; for (const socket of sockets) socket.destroy(); },
    reset() { Object.assign(state, { down: false, stall: false, status: 0, bytesPerSecond: 0, latency: 0, peak: state.open, requests: 0, bytes: 0 }); },
    close() { server.close(); for (const socket of sockets) socket.destroy(); },
  };
}
