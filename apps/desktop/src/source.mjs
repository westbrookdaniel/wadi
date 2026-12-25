// Reads one provider link for the converter or the player. Drops, stalls and brief provider
// errors are resumed here at the same byte, so neither of them sees most interruptions.
// Reasons are fixed sentences: provider links and credentials never reach logs or the UI.
const USER_AGENT = 'Lavf/60.3.100';
const STALL_MS = 15000;
const OFFLINE = ['ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'ENETDOWN', 'EHOSTUNREACH', 'EADDRNOTAVAIL'];
const SUBTITLE_BYTES = 32 * 1024 * 1024;
const PLAYLIST = /^\s*(#EXTM3U|(<\?xml[^>]*>\s*)?<MPD)/;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export const forwardedHeaders = headers => Object.entries(headers).filter(([key]) => !['host', 'connection', 'content-length', 'range', 'transfer-encoding', 'upgrade', 'expect', 'keep-alive'].includes(key.toLowerCase()));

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
    serve, checkRanges,
  };
  let promisesRanges = false;
  const drop = response => { void response.body?.cancel().catch(() => {}); };
  const refuse = (res, status) => {
    // What the provider said about its body. The window still needs our own headers to see the status.
    for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) res.removeHeader(name);
    res.writeHead(status).end();
  };
  /** Nothing here can be read as a video. FFmpeg is given the address instead. */
  const foundPlaylist = (res, kind) => { source.playlist = kind; refuse(res, 404); };

  async function open(first, last, signal) {
    // One value for each name, however the addon capitalised it.
    const request = new Headers({ 'User-Agent': USER_AGENT });
    for (const [key, value] of forwardedHeaders(headers)) request.set(key, value);
    request.set('Accept-Encoding', 'identity');
    request.set('Range', `bytes=${first}-${last ?? ''}`);
    const response = await fetch(url, { signal, headers: request });
    if (!response.ok && response.status !== 416) {
      drop(response);
      throw new Failure(httpReason(response.status), { status: response.status, retry: response.status >= 500 || [408, 425, 429].includes(response.status) });
    }
    return response;
  }

  /** Some hosts send the whole file for "from the start" but do serve other ranges, so ask before giving up on seeking. */
  async function checkRanges(signal) {
    if (source.seekable || !promisesRanges) return;
    try {
      const response = await open(1, 1, AbortSignal.any([signal, AbortSignal.timeout(stallMs)]));
      drop(response);
      source.seekable = response.status === 206;
    } catch { /* Reading from the top still works. */ }
  }

  async function serve(req, res) {
    // FFmpeg asks once more after a failure. It has already had every try worth making.
    if (source.failure) { res.writeHead(source.status).end(); return; }
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    const first = range ? Number(range[1]) : 0, last = range?.[2] ? Number(range[2]) : null;
    const closed = new AbortController();
    res.once('close', () => closed.abort());
    let sent = 0, tries = 0, size = null;
    while (!closed.signal.aborted) {
      const attempt = new AbortController();
      let timer, stalled = false;
      const watch = () => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; attempt.abort(); }, stallMs); };
      try {
        watch();
        const response = await open(first + sent, last, AbortSignal.any([closed.signal, attempt.signal]));
        const type = response.headers.get('content-type') ?? '';
        // Unpacked on arrival, so neither its length nor its byte positions match what is sent on.
        const packed = !['', 'identity'].includes(response.headers.get('content-encoding') ?? '');
        const named = video && response.ok && (/mpegurl|dash\+xml/i.test(type) || /\.(m3u8|mpd)$/i.test(new URL(response.url).pathname));
        const part = /^bytes (\d+)-\d+\/(\d+)/.exec(response.headers.get('content-range') ?? '');
        if (!sent) {
          if (response.ok) {
            size = part ? Number(part[2]) : response.status === 200 && !packed && Number(response.headers.get('content-length')) || null;
            source.seekable = response.status === 206;
            promisesRanges ||= source.seekable || !packed && /bytes/i.test(response.headers.get('accept-ranges') ?? '');
          }
          res.statusCode = range ? response.status : response.status === 206 ? 200 : response.status;
          for (const key of ['content-type', ...(packed ? [] : ['content-length']), ...(range ? ['content-range', 'accept-ranges'] : [])]) if (response.headers.has(key)) res.setHeader(key, response.headers.get(key));
        } else if (response.status === 416) {
          // The host promised more than it has. Hanging up tells the reader that this is the end.
          drop(response); res.destroy(); return;
        } else if (response.status !== 206 || packed) {
          drop(response);
          throw new Failure('The network connection to the provider failed.');
        } else if (part && (Number(part[1]) !== first + sent || size && Number(part[2]) !== size)) {
          drop(response);
          throw new Failure('The provider replaced the video while it was playing.');
        }
        if (req.method === 'HEAD' || !response.body) { drop(response); if (named) foundPlaylist(res, 'named'); else res.end(); return; }
        for await (const chunk of response.body) {
          clearTimeout(timer);
          if (video && response.ok && first + sent === 0) {
            // Hosts often send a playlist, or a real video, under the wrong type.
            const text = Buffer.from(chunk.subarray(0, 512)).toString('utf8').replace(/^\uFEFF/, '');
            if (PLAYLIST.test(text)) { foundPlaylist(res, text.includes('#EXTM3U') ? 'hls' : 'dash'); return; }
            // Named as one, but not one that is known here. FFmpeg may still make sense of it.
            if (named) { foundPlaylist(res, 'named'); return; }
            if (/^text\/html/i.test(type) && /^\s*</.test(text)) throw new Failure('The provider sent a web page instead of a video.');
          }
          tries = 0; source.reconnecting = false;
          sent += chunk.length; source.received += chunk.length;
          if (!video && sent > SUBTITLE_BYTES) { res.destroy(); return; }
          // While the reader is not taking more, a quiet provider is not a stalled one.
          if (!res.write(chunk)) await new Promise(resolve => { const done = () => { res.off('drain', done); closed.signal.removeEventListener('abort', done); resolve(); }; res.on('drain', done); closed.signal.addEventListener('abort', done); });
          if (closed.signal.aborted) return;
          watch();
        }
        // Some proxies end a dropped transfer as if it were complete.
        if (response.ok && size && sent < Math.min(size, (last ?? Infinity) + 1) - first) throw new Failure('The network connection to the provider failed.', { retry: true });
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
          if (res.headersSent) res.destroy(); else refuse(res, failure.status);
          return;
        }
        source.reconnecting = started;
        await Promise.race([sleep(failure.offline ? 2000 : Math.min(4000, 500 * 2 ** Math.floor(tries - 1))), new Promise(resolve => closed.signal.addEventListener('abort', resolve, { once: true }))]);
      } finally { clearTimeout(timer); }
    }
  }
  return source;
}
