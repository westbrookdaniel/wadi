// Reads one provider link for the converter or the player. Drops, stalls and brief provider
// errors are resumed here at the same byte, so neither of them sees most interruptions.
// Reasons are fixed sentences: provider links and credentials never reach logs or the UI.
const USER_AGENT = 'Lavf/60.3.100';
const STALL_MS = 15000;
const OFFLINE = ['ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'ENETDOWN', 'EHOSTUNREACH', 'EADDRNOTAVAIL'];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export const forwardedHeaders = headers => Object.entries(headers).filter(([key]) => !['host', 'connection', 'content-length', 'range'].includes(key.toLowerCase()));

export function httpReason(status) {
  if (status === 401 || status === 403) return `The provider refused the link (HTTP ${status}).`;
  if (status === 404) return 'The provider could not find the video (HTTP 404).';
  if (status === 410) return 'The link has expired (HTTP 410).';
  if (status === 429) return 'The provider is limiting requests (HTTP 429).';
  return `The provider returned an error (HTTP ${status}).`;
}

class Failure extends Error {
  constructor(reason, { status = 502, retry = false, offline = false, slow = false } = {}) { super(reason); Object.assign(this, { status, retry, offline, slow }); }
}

function networkFailure(error, stalled) {
  if (error instanceof Failure) return error;
  if (stalled) return new Failure('The provider took too long to respond.', { retry: true, slow: true });
  const code = error?.cause?.code ?? error?.code;
  if (code === 'ENOTFOUND') return new Failure('The provider address could not be reached.', { retry: true, offline: true });
  return new Failure('The network connection to the provider failed.', { retry: true, offline: OFFLINE.includes(code) });
}

export function createSource({ url, headers }, { video = true, stallMs = STALL_MS } = {}) {
  const source = {
    /** Why this link cannot be read any more, once nothing else is worth trying. */
    failure: null,
    status: 502,
    reconnecting: false,
    received: 0,
    /** False when the provider ignores byte ranges, so nothing can skip ahead in the file. */
    seekable: true,
    /** An HLS or DASH address. FFmpeg opens these itself, because their segments are separate links. */
    playlist: false,
    serve,
  };

  async function open(first, last, signal) {
    const response = await fetch(url, { signal, headers: { 'User-Agent': USER_AGENT, ...Object.fromEntries(forwardedHeaders(headers)), 'Accept-Encoding': 'identity', Range: `bytes=${first}-${last ?? ''}` } });
    if (!response.ok && response.status !== 416) {
      void response.body?.cancel().catch(() => {});
      throw new Failure(httpReason(response.status), { status: response.status, retry: response.status >= 500 || [408, 425, 429].includes(response.status) });
    }
    return response;
  }

  async function serve(req, res) {
    // FFmpeg asks once more after a failure. It has already had every try worth making.
    if (source.failure) { res.writeHead(source.status).end(); return; }
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    const first = range ? Number(range[1]) : 0, last = range?.[2] ? Number(range[2]) : null;
    const closed = new AbortController();
    res.once('close', () => closed.abort());
    let sent = 0, tries = 0;
    while (!closed.signal.aborted) {
      const attempt = new AbortController();
      let timer, stalled = false;
      const watch = () => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; attempt.abort(); }, stallMs); };
      try {
        watch();
        const response = await open(first + sent, last, AbortSignal.any([closed.signal, attempt.signal]));
        if (!sent) {
          const type = response.headers.get('content-type') ?? '';
          if (video && /mpegurl|dash\+xml/i.test(type) || video && /\.(m3u8|mpd)$/i.test(new URL(response.url).pathname)) {
            source.playlist = true;
            void response.body?.cancel().catch(() => {});
            res.writeHead(302, { Location: url }).end();
            return;
          }
          if (video && /^text\/html/i.test(type)) { void response.body?.cancel().catch(() => {}); throw new Failure('The provider sent a web page instead of a video.'); }
          if (response.status === 200) source.seekable = false;
          if (!res.headersSent) {
            res.statusCode = range ? response.status : response.status === 206 ? 200 : response.status;
            for (const key of ['content-type', 'content-length', ...(range ? ['content-range', 'accept-ranges'] : [])]) if (response.headers.has(key)) res.setHeader(key, response.headers.get(key));
          }
        } else if (response.status !== 206) {
          void response.body?.cancel().catch(() => {});
          throw new Failure('The network connection to the provider failed.');
        }
        if (req.method === 'HEAD' || !response.body) { void response.body?.cancel().catch(() => {}); res.end(); return; }
        for await (const chunk of response.body) {
          clearTimeout(timer);
          tries = 0; source.reconnecting = false;
          sent += chunk.length; source.received += chunk.length;
          // While the reader is not taking more, a quiet provider is not a stalled one.
          if (!res.write(chunk)) await new Promise(resolve => { const done = () => { res.off('drain', done); closed.signal.removeEventListener('abort', done); resolve(); }; res.on('drain', done); closed.signal.addEventListener('abort', done); });
          if (closed.signal.aborted) return;
          watch();
        }
        res.end();
        return;
      } catch (error) {
        if (closed.signal.aborted) return;
        const failure = networkFailure(error, stalled), started = source.received > 0;
        // Wait out a lost connection. A provider that answers badly gets about fifteen seconds
        // once the video is under way, and one more chance before that.
        tries += started && failure.offline ? 0.1 : failure.slow ? 2 : 1;
        if (!failure.retry || tries >= (started ? 6 : 2)) {
          source.failure = failure.message; source.status = failure.status; source.reconnecting = false;
          if (res.headersSent) res.destroy(); else res.writeHead(failure.status).end();
          return;
        }
        source.reconnecting = started;
        await Promise.race([sleep(failure.offline ? 2000 : Math.min(4000, 500 * 2 ** Math.floor(tries - 1))), new Promise(resolve => closed.signal.addEventListener('abort', resolve, { once: true }))]);
      } finally { clearTimeout(timer); }
    }
  }
  return source;
}
