// One provider link read on its own, against hosts that answer oddly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { createSource } from './source.mjs';

const film = Buffer.from(Array.from({ length: 300000 }, (_, i) => i % 251));
const from = req => Number(/^bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0);
/** Reads a link the way FFmpeg does and returns what arrived, however it ended. */
async function read(answer, { headers = {}, options, range = 'bytes=0-', wait = 0 } = {}) {
  const requests = [];
  const host = createServer((req, res) => { requests.push(req); answer(req, res, requests.length); });
  const proxy = createServer((req, res) => source.serve(req, res));
  for (const server of [host, proxy]) await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const source = createSource({ url: `http://127.0.0.1:${host.address().port}/film?token=secret`, headers }, { stallMs: 500, ...options });
  const chunks = [];
  let status, complete = true;
  try {
    const response = await fetch(`http://127.0.0.1:${proxy.address().port}`, { headers: { Range: range }, signal: AbortSignal.timeout(8000) });
    status = response.status;
    await new Promise(resolve => setTimeout(resolve, wait));
    for await (const chunk of response.body) chunks.push(chunk);
  } catch { complete = false; }
  for (const server of [host, proxy]) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  return { source, requests, status, complete, body: Buffer.concat(chunks) };
}
const part = (req, res, size = film.length, length = { 'Content-Length': size - from(req) }) => { const at = from(req); res.writeHead(206, { 'Content-Range': `bytes ${at}-${size - 1}/${size}`, ...length }); return film.subarray(at); };

test('sends each header once, however the addon capitalised it', { timeout: 15000 }, async () => {
  const { requests } = await read((req, res) => res.end(film), { headers: { 'user-agent': 'Player/1', 'accept-encoding': 'gzip', 'transfer-encoding': 'chunked' } });
  assert.equal(requests[0].headers['user-agent'], 'Player/1');
  assert.doesNotMatch(requests[0].headers['accept-encoding'], /gzip/);
});

test('a page saying there is nothing past the end does not condemn the video', { timeout: 15000 }, async () => {
  const { source, status } = await read((req, res) => res.writeHead(416, { 'Content-Type': 'text/html' }).end('<html>'), { range: 'bytes=999999-' });
  assert.equal(status, 416);
  assert.equal(source.failure, null);
});

test('a transfer cut short politely is picked up again', { timeout: 15000 }, async () => {
  const { body, requests } = await read((req, res, count) => { const rest = part(req, res, film.length, {}); res.end(count === 1 ? rest.subarray(0, 100000) : rest); });
  assert.ok(body.equals(film));
  assert.equal(requests[1].headers.range, 'bytes=100000-');
});

test('a connection cut with bytes still on their way neither loses nor repeats any', { timeout: 15000 }, async () => {
  const long = Buffer.concat(Array(40).fill(film));
  const { body, requests } = await read((req, res, count) => {
    const at = from(req);
    res.writeHead(206, { 'Content-Range': `bytes ${at}-${long.length - 1}/${long.length}`, 'Content-Length': long.length - at });
    if (count > 1) res.end(long.subarray(at)); else { res.write(long.subarray(0, -1000)); setTimeout(() => res.destroy(), 100); }
  }, { wait: 200 });
  assert.ok(requests.length > 1);
  assert.ok(body.equals(long));
});

test('a host that promises more than it has ends the video instead of failing it', { timeout: 15000 }, async () => {
  const { body, source } = await read((req, res) => { if (from(req) >= film.length) res.writeHead(416).end(); else res.write(part(req, res, film.length + 500), () => setTimeout(() => res.destroy(), 50)); });
  assert.ok(body.equals(film));
  assert.equal(source.failure, null);
});

test('never joins two different files together', { timeout: 15000 }, async () => {
  const { body, source } = await read((req, res, count) => { if (count === 1) res.write(part(req, res).subarray(0, 100000), () => setTimeout(() => res.destroy(), 50)); else res.end(part(req, res, film.length - 7).subarray(0, -7)); });
  assert.equal(body.length, 100000);
  assert.equal(source.failure, 'The provider replaced the video while it was playing.');
});

test('subtitles packed against our wishes arrive whole, and endless ones do not', { timeout: 15000 }, async () => {
  const text = Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nHello\n\n'.repeat(500)), packed = gzipSync(text);
  const { body } = await read((req, res) => res.writeHead(200, { 'Content-Encoding': 'gzip', 'Content-Length': packed.length }).end(packed), { options: { video: false } });
  assert.ok(body.equals(text));
  const endless = await read((req, res) => { const more = () => { while (!res.destroyed && res.write(film)); }; res.on('drain', more); more(); }, { options: { video: false } });
  assert.equal(endless.complete, false);
  assert.ok(endless.body.length < 40e6);
});
