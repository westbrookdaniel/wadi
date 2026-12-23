import { createServer } from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, rm, open, readFile, stat, rename, writeFile } from 'node:fs/promises';
import { createWriteStream, createReadStream } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { createSource, forwardedHeaders, httpReason } from './source.mjs';
import { converterArgs, createPlan, describeAudio, describeSubtitles, firstTimestamp } from './plan.mjs';
const execute = promisify(execFile);
const sourceSchema = z.object({ url: z.url().refine(value => { const u=new URL(value); return ['http:','https:'].includes(u.protocol) && !u.username && !u.password; }), headers: z.record(z.string().regex(/^[A-Za-z0-9-]+$/), z.string().max(4096).refine(v=>!/[\r\n]/.test(v))).default({}) });
const inputSchema = sourceSchema.extend({
  id: z.string().uuid(), position: z.number().finite().nonnegative().default(0), audio: z.string().nullable().default(null),
  forceVideo: z.boolean().default(false), conversionEnabled: z.boolean().default(true),
  // Sent by newer interfaces. Without them, sessions work as they did before.
  audioLanguage: z.string().max(35).nullable().default(null), audioChannels: z.number().int().min(1).max(6).catch(2).default(2),
  canPlay: z.array(z.string()).default([]),
});
const progressSchema = z.object({ id: z.string().uuid(), position: z.number().finite().nonnegative() });
const PROTOCOLS = 'http,https,tcp,tls,crypto';
const ENCODERS = ['h264_videotoolbox', 'h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_vaapi', 'libx264'];
const AHEAD_SECONDS = 32, BEHIND_SECONDS = 30, CACHE_BYTES = 384 * 1024 * 1024, SEGMENT_BYTES = 400 * 1024 * 1024;
const MISSED_HEARTBEATS = 5;

/** Sorts converter output into a cause. The text itself may hold provider links, so it goes no further. */
function converterFailure(detail) {
  if (/No space left/i.test(detail)) return 'disk';
  if (/Unknown encoder|while opening encoder|initializing (output|encoder)|Cannot load|No (NVENC )?capable devices|Device creation failed|hwupload|VAAPI|Error submitting (video|a video) frame|encoding frame/i.test(detail)) return 'encoder';
  return 'converter';
}
/** FFmpeg opens playlists itself, so only its output says how the provider answered. */
function playlistStatus(detail) {
  const status = detail.match(/(?:HTTP(?: error)?|Server returned)\s*([45](?:\d|x){2})/i)?.[1];
  return status && (Number(status) || status);
}
const FAILURES = {
  conversionOff: 'This stream needs audio or video conversion. Enable conversion in device settings or choose another stream.',
  disk: 'This computer has run out of disk space for playback.',
  encoder: 'This computer could not convert the video.',
  converter: 'This video could not be read or converted.',
  short: 'The video stopped before the end.',
  slow: 'The provider took too long to respond.',
  unreadable: 'The provider did not return a readable video.',
  start: 'Could not start the bundled media converter.',
};

/** Saves an upload without ever pausing it: once FFmpeg hangs up, Node discards whatever a paused request had left. */
function store(req, path, limit, signal) {
  return new Promise((resolve, reject) => {
    const out = createWriteStream(path);
    let bytes = 0;
    const end = error => { signal.removeEventListener('abort', cancel); if (error) { req.destroy(); out.destroy(); reject(error); } else resolve(bytes); };
    const cancel = () => end(new Error('Playback cancelled'));
    signal.addEventListener('abort', cancel, { once: true });
    out.on('error', end); req.on('error', end);
    req.on('data', chunk => { bytes += chunk.length; if (bytes > limit) end(new Error('Local media segment is too large')); else out.write(chunk); });
    req.on('end', () => out.end(() => end()));
  });
}

export async function createMediaService({ directory, binaries, probeTimeout = 30000, stallMs, cacheBytes = CACHE_BYTES, heartbeatMs = 10000 }) {
  // Clearing what a crash left behind must not hold up the first window.
  const cleared = rm(directory, { recursive:true, force:true }).then(() => mkdir(directory, { recursive:true }));
  cleared.catch(() => {});
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const ffmpeg = join(binaries, 'ffmpeg'+suffix), ffprobe = join(binaries,'ffprobe'+suffix);
  const secret = randomBytes(32).toString('base64url');
  const producerSecret = randomBytes(32).toString('base64url');
  const jobs = new Map(), resources = new Map(), probeCache = new Map(), inputs = new Map();
  let closed = false, hardwareFailed = false;
  const cancelled = new Set(), probes = new Map();

  const wake = job => { const waiters = [...job.waiters]; job.waiters.clear(); for (const resolve of waiters) resolve(); };
  const changed = job => new Promise(resolve => { job.waiters.add(resolve); });
  const fail = (job, reason, retry = false) => {
    if (job.failure || !jobs.has(job.id)) return;
    job.failure = reason; job.retry = retry; job.process?.kill('SIGKILL'); wake(job);
  };
  const stop = async job => {
    if (!job) return;
    jobs.delete(job.id); inputs.delete(job.id);
    job.abort.abort(); wake(job);
    if (job.resourceId) resources.delete(job.resourceId);
    // The output is about to be deleted, so there is nothing to finish politely.
    if (job.process && job.process.exitCode === null && job.process.signalCode === null) await new Promise(resolve => { job.process.once('close', resolve); job.process.once('error', resolve); job.process.kill('SIGKILL'); });
    await rm(job.path,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  };

  const ahead = job => job.segments.at(-1) ? job.segments.at(-1).end - job.position : 0;
  /** Enough is ready, counting bytes as well as seconds so a huge file cannot fill the disk. */
  const full = job => ahead(job) >= AHEAD_SECONDS || ahead(job) >= 8 && job.segments.reduce((sum, segment) => sum + segment.bytes, 0) > cacheBytes;
  async function prune(job) {
    const total = job.segments.reduce((sum, segment) => sum + segment.bytes, 0);
    const keepAfter = job.position - (total > cacheBytes ? 2 : BEHIND_SECONDS);
    while (job.segments.length > 2 && job.segments[0].end < keepAfter) await rm(join(job.path, job.segments.shift().name), { force: true });
  }

  async function receive(job, file, req, res) {
    if (file.endsWith('.vtt')) {
      if (req.headers.expect === '100-continue') res.writeContinue();
      job.subtitles[file] = '';
      for await (const chunk of req.setEncoding('utf8')) job.subtitles[file] += chunk;
      res.writeHead(200).end(); return;
    }
    // Each upload has its own connection and waits for "100 Continue", which it gets only
    // once the one before has been stored. FFmpeg exits without waiting for an answer to its
    // last upload, so sharing a connection used to lose the end of the video.
    const previous = job.uploads;
    let release;
    job.uploads = new Promise(resolve => { release = resolve; });
    await previous;
    try {
      const segment = file !== 'index.m3u8';
      if (segment) while (jobs.has(job.id) && full(job)) await changed(job);
      if (!jobs.has(job.id)) { res.writeHead(410); res.end(); return; }
      if (req.headers.expect === '100-continue') res.writeContinue();
      const path = join(job.path, file);
      const bytes = await store(req, path + '.upload', segment ? SEGMENT_BYTES : 256 * 1024, job.abort.signal);
      if (segment) {
        if (job.offset === null) await readOffset(job, path + '.upload');
        job.sizes.set(file, bytes);
        await rename(path + '.upload', path);
      } else {
        // Only this service knows whether the converter reached the end or just lost its input.
        // The player waits a target duration before looking for more, which is too long when
        // keyframes are far apart, so ask it to look every second.
        const playlist = (await readFile(path + '.upload', 'utf8')).replace(/#EXT-X-ENDLIST\s*/, '').replace(/#EXT-X-TARGETDURATION:\d+/, '#EXT-X-TARGETDURATION:1');
        for (const [, length, name] of playlist.matchAll(/#EXTINF:([\d.]+),[^\n]*\n(segment\d+\.ts)/g)) {
          if (!job.sizes.has(name)) continue;
          job.producedEnd += Number(length);
          job.segments.push({ name, end: job.producedEnd, bytes: job.sizes.get(name) }); job.sizes.delete(name);
        }
        await writeFile(path + '.upload', playlist);
        await rename(path + '.upload', path);
        await prune(job);
        wake(job);
      }
      res.writeHead(200); res.end();
    } catch (error) {
      if (['ENOSPC', 'EDQUOT'].includes(error?.code)) fail(job, FAILURES.disk);
      throw error;
    } finally { release(); }
  }
  async function readOffset(job, path) {
    const file = await open(path);
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(4 * 1024 * 1024), 0, 4 * 1024 * 1024, 0);
      const first = firstTimestamp(buffer.subarray(0, bytesRead));
      job.offset = first === null ? job.start : Math.max(0, first + job.timeBase);
    } finally { await file.close(); }
  }

  const handleRequest = async (req,res) => {
    try {
      const url = new URL(req.url,'http://127.0.0.1');
      // Only the converter and ffprobe know this path. They read the provider through it, and
      // the converter uploads through it: delaying a segment applies cross-platform backpressure
      // without stopping the renderer or discarding its paused frame.
      if (url.pathname.startsWith('/'+producerSecret+'/')) {
        const [, , id, file] = url.pathname.split('/');
        if (req.headers.origin) { res.writeHead(403); res.end(); return; }
        if (file === 'input' && ['GET','HEAD'].includes(req.method) && inputs.has(id)) { await inputs.get(id).serve(req, res); return; }
        const job = jobs.get(id);
        if (req.method !== 'PUT' || !job || !/^(index\.m3u8|segment\d+\.ts|subtitle\d+\.vtt)$/.test(file ?? '')) { res.writeHead(403); res.end(); return; }
        req.setTimeout(0); res.setTimeout(0);
        await receive(job, file, req, res); return;
      }
      if (!url.pathname.startsWith('/'+secret+'/') || req.headers.origin && req.headers.origin !== 'wadi://app') {res.writeHead(403);res.end();return;}
      res.setHeader('Access-Control-Allow-Origin','wadi://app');
      res.setHeader('Access-Control-Allow-Headers','Range');
      res.setHeader('Access-Control-Expose-Headers','Content-Range,Content-Length,Accept-Ranges');
      res.setHeader('Cache-Control','no-store');
      if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
      if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);res.end();return;}
      const [, ,kind,id,file] = url.pathname.split('/');
      if(kind==='resource') {
        const entry=resources.get(id); if(!entry){res.writeHead(404);res.end();return;}
        entry.touched=Date.now();
        await entry.source.serve(req,res);return;
      }
      const job=jobs.get(id);
      if(kind!=='session'||!job||!/^index\.m3u8$|^segment\d+\.ts$|^subtitle\d+\.vtt$/.test(file??'')){res.writeHead(404);res.end();return;}
      job.idle=0;
      if(file.endsWith('.vtt')){res.setHeader('Content-Type','text/vtt; charset=utf-8');res.end(job.subtitles[file]||'WEBVTT\n\n');return;}
      const path=join(job.path,file);
      res.setHeader('Content-Type',file.endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp2t');
      const info=await stat(path);res.setHeader('Content-Length',info.size);
      if(req.method==='HEAD')res.end();else await pipeline(createReadStream(path),res);
    } catch { if(res.headersSent)res.destroy();else{res.writeHead(404);res.end();} }
  };
  const server = createServer(handleRequest);
  server.on('checkContinue', handleRequest);
  server.requestTimeout = 0; // A paused converter may wait indefinitely for buffer space.
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const address=`127.0.0.1:${server.address().port}`, base=`http://${address}/${secret}`;
  const inputUrl = id => `http://${address}/${producerSecret}/${id}/input`;
  const networkArgs = (input, source) => ['-protocol_whitelist',PROTOCOLS,
    // Everything else is read through this service, which has its own shorter limits.
    ...(source?.playlist ? ['-rw_timeout','15000000'] : []),
    ...(source?.playlist && forwardedHeaders(input.headers).length ? ['-headers',forwardedHeaders(input.headers).map(([k,v])=>`${k}: ${v}\r\n`).join('')] : [])];

  const probe = async (input, source) => {
    const key=JSON.stringify([input.url,input.headers]);
    if(probeCache.has(key)){const {data,...facts}=probeCache.get(key);Object.assign(source,facts);return data;}
    const controller = new AbortController(); probes.set(input.id, controller);
    try {
      const inspect = address => execute(ffprobe,[...networkArgs(input, source),'-v','error','-show_streams','-show_format','-of','json',address],{signal:controller.signal,timeout:probeTimeout,maxBuffer:2*1024*1024,windowsHide:true});
      let result;
      try { result = await inspect(inputUrl(input.id)); }
      // Its headers must go to the provider rather than to this service, so open it again by name.
      catch (error) { if (!source.playlist || controller.signal.aborted) throw error; result = await inspect(input.url); }
      const data=JSON.parse(result.stdout);
      if (!data.streams?.some(stream => ['video','audio'].includes(stream.codec_type))) throw new Error('No media streams');
      if(probeCache.size>=8)probeCache.delete(probeCache.keys().next().value);
      probeCache.set(key,{data,seekable:source.seekable,playlist:source.playlist});
      return data;
    } catch (error) {
      if (controller.signal.aborted) throw new Error('Playback cancelled');
      const detail = String(error.stderr ?? '');
      const status = source.playlist && playlistStatus(detail);
      throw new Error(source.failure ?? (error.killed ? FAILURES.slow : status ? httpReason(status) : FAILURES.unreadable));
    }
    finally { probes.delete(input.id); }
  };

  const describe = (job, plan, url) => ({ id: job.id, url, duration: plan.duration, offset: job.offset ?? 0, position: job.begin, hasVideo: Boolean(plan.video), hasAudio: Boolean(plan.audio),
    audioTracks: describeAudio(plan), selectedAudioTrackId: plan.audio ? String(plan.audio.index) : null, mode: plan.mode, live: job.source.playlist && !plan.duration,
    subtitles: describeSubtitles(plan).map(track => ({ ...track, url: track.text && plan.mode !== 'direct' ? `${base}/session/${job.id}/subtitle${track.id}.vtt` : null })) });

  function convert(job, input, encoder) {
    const plan = job.plan;
    const args = converterArgs(plan, {
      input: job.source.playlist ? input.url : inputUrl(job.id), network: networkArgs(input, job.source), encoder,
      position: job.source.playlist && !plan.duration ? 0 : input.position, channels: input.audioChannels,
      // A local username activates FFmpeg's automatic Expect: 100-continue
      // handshake on each upload. The random path token authorizes this endpoint.
      output: file => `http://producer@${address}/${producerSecret}/${job.id}/${file}`,
    });
    // A failed attempt can leave an empty segment behind.
    job.segments=[];job.sizes.clear();job.offset=null;
    const child=spawn(ffmpeg,args,{stdio:['ignore','ignore','pipe'],windowsHide:true});job.process=child;job.encoder=plan.video?(plan.copyVideo?'copy':encoder):null;
    let detail = '';
    child.stderr.setEncoding('utf8').on('data', text => { detail = (detail + text).slice(-4096); });
    child.on('error',()=>fail(job, FAILURES.start));
    child.on('close', async code => {
      if (job.process !== child || !jobs.has(job.id)) return;
      await job.uploads;
      if (job.failure || job.process !== child || !jobs.has(job.id)) return;
      // FFmpeg reports success when its input disappears, so ask the source first.
      if (job.source.failure) { fail(job, job.source.failure); return; }
      if (code !== 0) {
        const status = job.source.playlist && playlistStatus(detail);
        if (status) { fail(job, httpReason(status)); return; }
        const cause = converterFailure(detail);
        if (cause === 'encoder' && encoder !== 'libx264') {
          hardwareFailed = true;
          if (!job.producedEnd) { convert(job, input, 'libx264'); return; }
        }
        // Some files cannot be copied as they are, such as H.264 in an AVI, but still convert.
        if (cause === 'converter' && plan.copyVideo && !job.producedEnd) {
          if (!input.conversionEnabled) { fail(job, FAILURES.conversionOff); return; }
          job.plan = createPlan(job.data, { ...input, forceVideo: true }, job.source); convert(job, input, hardwareFailed ? 'libx264' : encoder); return;
        }
        fail(job, FAILURES[cause], cause !== 'disk'); return;
      }
      if (!job.producedEnd) { fail(job, FAILURES.unreadable); return; }
      const end = (job.offset ?? job.start) + job.producedEnd;
      if (plan.duration && end < plan.duration - Math.max(30, plan.duration * 0.02)) { fail(job, FAILURES.short); return; }
      if (job.source.playlist && !plan.duration) { fail(job, 'The live stream stopped.', true); return; }
      const path = join(job.path, 'index.m3u8');
      try { await writeFile(path + '.upload', await readFile(path, 'utf8') + '#EXT-X-ENDLIST\n'); await rename(path + '.upload', path); } catch { fail(job, FAILURES.converter, true); return; }
      job.finished = true; wake(job);
    });
  }

  const start = async payload => {
    if(closed)throw new Error('App is closing');
    await cleared;
    const input=inputSchema.parse(payload), id=input.id;
    if(cancelled.delete(id))throw new Error('Playback cancelled');
    const source=createSource(input,{ stallMs }); inputs.set(id, source);
    let data;
    try { data=await probe(input, source); } catch (error) { inputs.delete(id); throw error; }
    const plan=createPlan(data,input,source);
    if (!input.conversionEnabled && plan.needsConversion) { inputs.delete(id); throw new Error(FAILURES.conversionOff); }
    for(const job of jobs.values())await stop(job);
    const path=join(directory,id);await mkdir(path);
    // Nothing waits between here and the job existing, so no stop can be missed.
    if(closed||cancelled.delete(id)){inputs.delete(id);await rm(path,{recursive:true,force:true});throw new Error('Playback cancelled');}
    const position=source.playlist&&!plan.duration?0:input.position;
    const job={id,path,source,data,plan,idle:0,failure:null,retry:false,finished:false,process:null,encoder:null,abort:new AbortController(),waiters:new Set(),uploads:Promise.resolve(),
      // `offset` is where the session really begins in the video. Without byte ranges the converter restarts its clock at the position.
      start:position,offset:null,timeBase:plan.seekable||!position?-plan.startTime:position,position:0,producedEnd:0,segments:[],sizes:new Map(),subtitles:{}};
    jobs.set(id,job);
    if(plan.mode==='direct') {
      job.offset=0;job.resourceId=randomUUID();resources.set(job.resourceId,{source,touched:Date.now()});
      return describe(job,plan,`${base}/resource/${job.resourceId}`);
    }
    const encoder=process.env.WADI_VIDEO_ENCODER ?? (process.platform==='darwin'?'h264_videotoolbox':'libx264');
    if(!ENCODERS.includes(encoder)){await stop(job);throw new Error('Unsupported WADI_VIDEO_ENCODER');}
    convert(job,input,hardwareFailed?'libx264':encoder);
    // Wait as long as something is still arriving, and no longer.
    let received=-1,quiet=0;
    const ticker=setInterval(()=>{
      const total=source.received+job.producedEnd;
      quiet=total===received&&!job.source.playlist?quiet+1:0;received=total;
      if(quiet>=20||(job.waited=(job.waited??0)+1)>=90)fail(job,FAILURES.slow);
    },1000);
    try {
      for(;;){
        if(!jobs.has(id)||closed)throw new Error('Playback cancelled');
        if(job.failure){const reason=job.failure;await stop(job);throw new Error(reason);}
        if(job.finished||job.producedEnd&&job.offset+job.producedEnd>position){
          // The real end can come a little before the reported length.
          job.begin=job.finished?Math.max(job.offset,Math.min(position,job.offset+job.producedEnd-1)):position;
          job.position=job.begin-job.offset;
          return describe(job,job.plan,`${base}/session/${id}/index.m3u8`);
        }
        await changed(job);
      }
    } finally { clearInterval(ticker); }
  };
  // Serialize session changes so rapid seeks cannot leave orphaned converters.
  let operations=Promise.resolve();
  const serialized=action=>{const next=operations.then(action);operations=next.catch(()=>{});return next;};
  // Counted rather than timed, so sleeping does not look like a missing player.
  const timer=setInterval(()=>{
    for(const job of jobs.values())if(++job.idle>=MISSED_HEARTBEATS)void serialized(()=>stop(job));
    for(const [id,resource]of resources)if(Date.now()-resource.touched>3600000&&![...jobs.values()].some(job=>job.resourceId===id))resources.delete(id);
  },heartbeatMs);timer.unref();
  const ended={error:'Playback session ended',retry:true};
  /** A failure matters once the video already prepared has been watched. */
  const report=job=>{
    const failure=job.failure??(job.resourceId?job.source.failure:null);
    const watched=Boolean(job.resourceId)||ahead(job)<2;
    return { error:failure&&watched?failure:null, ...(failure&&watched&&job.retry?{retry:true}:{}), ...(job.source.reconnecting||failure&&!watched?{reconnecting:true}:{}) };
  };
  return {
    command: async(action,payload)=>{
      if(action==='start')return serialized(()=>start(payload));
      if(action==='stop'){const id=z.string().uuid().parse(payload);cancelled.add(id);if(cancelled.size>100)cancelled.delete(cancelled.values().next().value);probes.get(id)?.abort();return stop(jobs.get(id));}
      if(action==='progress') {
        const input=progressSchema.parse(payload);
        const job=jobs.get(input.id);
        if(!job)return ended;
        job.idle=0; job.position=Math.max(0,input.position-(job.offset??0));
        await prune(job); wake(job);
        return report(job);
      }
      if(action==='status'){const job=jobs.get(z.string().uuid().parse(payload));if(!job)return ended;job.idle=0;return {...report(job),encoder:job.encoder};}
      if(action==='resource'){const input=sourceSchema.parse(payload);if(resources.size>=200)resources.delete(resources.keys().next().value);const id=randomUUID();resources.set(id,{source:createSource(input,{video:false}),touched:Date.now()});return `${base}/resource/${id}`;}
      throw new Error('Unknown media operation');
    },
    /** Ends every session, such as when the window showing them has crashed. */
    stopAll:async()=>{await Promise.all([...jobs.values()].map(stop));},
    close:async()=>{closed=true;for(const controller of probes.values())controller.abort();clearInterval(timer);server.closeAllConnections();server.close();await Promise.all([...jobs.values()].map(stop));resources.clear();},
  };
}
