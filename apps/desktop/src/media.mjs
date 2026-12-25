import { createServer } from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, rm, open, stat, rename } from 'node:fs/promises';
import { createWriteStream, createReadStream } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { createSource, forwardedHeaders, httpReason } from './source.mjs';
import { converterArgs, createPlan, describeAudio, describeSubtitles, firstTimestamp, needsFirstFrame, startsCleanly } from './plan.mjs';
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

/** FFmpeg opens playlists itself, so only its output says how the provider answered. */
function playlistStatus(detail) {
  const status = detail.match(/(?:HTTP(?: error)?|Server returned)\s*([45](?:\d|x){2})/i)?.[1];
  return status && (Number(status) || status);
}
const TOOLS = { windowsHide: true };
const FAILURES = {
  conversionOff: 'This stream needs audio or video conversion. Enable conversion in device settings or choose another stream.',
  disk: 'This computer has run out of disk space for playback.',
  converter: 'This video could not be read or converted.',
  short: 'The video stopped before the end.',
  slow: 'The provider took too long to respond.',
  unreadable: 'The provider did not return a readable video.',
  start: 'Could not start the bundled media converter.',
};

const outOfSpace = error => ['ENOSPC', 'EDQUOT'].includes(error?.code);

/** Saves an upload without ever pausing it: once FFmpeg hangs up, Node discards whatever a paused request had left. */
function store(req, path, limit, signal) {
  return new Promise((resolve, reject) => {
    // A converter that died while waiting has nothing left to send, or to say so with.
    if (req.destroyed) { reject(new Error('The converter hung up')); return; }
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
  const cleared = rm(directory, { recursive:true, force:true }).catch(() => {});
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const ffmpeg = join(binaries, 'ffmpeg'+suffix), ffprobe = join(binaries,'ffprobe'+suffix);
  const secret = randomBytes(32).toString('base64url');
  const producerSecret = randomBytes(32).toString('base64url');
  const jobs = new Map(), resources = new Map(), probeCache = new Map(), inputs = new Map();
  /** Newer FFmpeg refuses parts of a playlist by their names, and hosts call theirs anything. A system FFmpeg may not know the option. */
  let anyPartName = null;
  const learnPartNames = async () => {
    if (anyPartName) return;
    const { stdout } = await execute(ffprobe, ['-hide_banner', '-h', 'demuxer=hls'], TOOLS).catch(() => ({ stdout: '' }));
    anyPartName = stdout.includes('-extension_picky') ? ['-extension_picky', '0'] : [];
  };
  /** Videos that Chromium cannot pick up partway through unless they are converted. */
  const uncopyable = new Set();
  let closed = false, hardwareFailed = false;
  /** Sessions still being opened, each with the signal that cancels it. */
  const opening = new Map();

  const wake = job => { const waiters = [...job.waiters]; job.waiters.clear(); for (const resolve of waiters) resolve(); };
  const changed = job => new Promise(resolve => { job.waiters.add(resolve); });
  const fail = (job, reason, retry = false) => {
    if (job.failure || !jobs.has(job.id)) return;
    // Look at the file afresh next time, in case it is the file that changed.
    job.failure = reason; job.retry = retry; probeCache.delete(job.key); job.process?.kill('SIGKILL'); wake(job);
  };
  const stop = async job => {
    if (!job) return;
    jobs.delete(job.id); inputs.delete(job.id);
    job.abort.abort(); wake(job);
    if (job.resourceId) resources.delete(job.resourceId);
    // The output is about to be deleted, so there is nothing to finish politely.
    if (job.process && job.process.exitCode === null && job.process.signalCode === null) await new Promise(resolve => { job.process.once('close', resolve); job.process.once('error', resolve); job.process.kill('SIGKILL'); });
    // Anything Windows still holds open is cleared at the next launch instead.
    await rm(job.path,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{});
  };

  const ahead = job => job.segments.at(-1) ? job.segments.at(-1).end - job.position : 0;
  const cachedBytes = job => job.segments.reduce((sum, segment) => sum + segment.bytes, 0);
  /** Enough is ready, counting bytes as well as seconds so a huge file cannot fill the disk. */
  const full = job => ahead(job) >= AHEAD_SECONDS || ahead(job) >= 8 && cachedBytes(job) > cacheBytes;
  async function prune(job) {
    const keepAfter = job.position - (cachedBytes(job) > cacheBytes ? 2 : BEHIND_SECONDS);
    while (job.segments.length > 2 && job.segments[0].end < keepAfter) await rm(join(job.path, job.segments.shift().name), { force: true });
  }

  /** Built here because only this service knows whether the converter reached the end or just lost its input. */
  const playlist = job => ['#EXTM3U', '#EXT-X-VERSION:3',
    // Players wait this long before looking for more, so ask for every second however far apart keyframes are.
    '#EXT-X-TARGETDURATION:1', `#EXT-X-MEDIA-SEQUENCE:${job.segments[0]?.number ?? 0}`,
    ...job.segments.map(({ name, start, end }) => `#EXTINF:${(end - start).toFixed(6)},\n${name}`), ...(job.finished ? ['#EXT-X-ENDLIST'] : []), ''].join('\n');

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
      if (file === 'index.m3u8') {
        if (req.headers.expect === '100-continue') res.writeContinue();
        let text = '';
        for await (const chunk of req.setEncoding('utf8')) text += chunk;
        for (const [, length, name, number] of text.matchAll(/#EXTINF:([\d.]+),[^\n]*\n(segment(\d+)\.ts)/g)) {
          if (!job.sizes.has(name)) continue;
          const start = job.segments.at(-1)?.end ?? job.offset;
          job.segments.push({ name, number, start, end: start + Number(length), bytes: job.sizes.get(name) }); job.sizes.delete(name);
        }
        await prune(job); wake(job);
      } else {
        const hungUp = () => wake(job);
        req.once('close', hungUp);
        while (jobs.has(job.id) && full(job) && !req.destroyed) await changed(job);
        req.off('close', hungUp);
        if (!jobs.has(job.id)) { res.writeHead(410); res.end(); return; }
        if (req.headers.expect === '100-continue') res.writeContinue();
        const path = join(job.path, file);
        const bytes = await store(req, path + '.upload', SEGMENT_BYTES, job.abort.signal);
        const start = await readStart(path + '.upload');
        if (job.plan.copyVideo && job.plan.video.codec_name === 'h264' && !startsCleanly(start)) {
          uncopyable.add(job.key);
          // Until the player has something, the converter can start again unnoticed.
          if (job.begin === null) job.process.kill('SIGKILL');
          else fail(job, job.input.conversionEnabled ? FAILURES.converter : FAILURES.conversionOff, job.input.conversionEnabled);
          res.destroy(); return;
        }
        job.offset ??= firstTimestamp(start) ?? job.start;
        await rename(path + '.upload', path);
        job.sizes.set(file, bytes);
      }
      res.writeHead(200); res.end();
    } catch (error) {
      if (outOfSpace(error)) fail(job, FAILURES.disk);
      throw error;
    } finally { release(); }
  }
  async function readStart(path) {
    const file = await open(path);
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(4 * 1024 * 1024), 0, 4 * 1024 * 1024, 0);
      return buffer.subarray(0, bytesRead);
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
      if(file==='index.m3u8'){res.setHeader('Content-Type','application/vnd.apple.mpegurl');res.end(playlist(job));return;}
      const path=join(job.path,file);
      res.setHeader('Content-Type','video/mp2t');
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
    // Newer FFmpeg does not look inside a file for a playlist that its name and type do not mention.
    ...(source?.playlist === 'hls' ? ['-f','hls',...(anyPartName ?? [])] : []),
    // Everything else is read through this service, which has its own shorter limits.
    ...(source?.playlist ? ['-rw_timeout','15000000'] : []),
    ...(source?.playlist && forwardedHeaders(input.headers).length ? ['-headers',forwardedHeaders(input.headers).map(([k,v])=>`${k}: ${v}\r\n`).join('')] : [])];

  const inspectWith = (input, source, wanted, address, signal) => execute(ffprobe,[...networkArgs(input, source),'-v','error',...wanted,'-of','json',address],{...TOOLS,signal,timeout:probeTimeout,maxBuffer:2*1024*1024});
  /** Plans a conversion again once the first frame has told what the file did not. A copied picture carries its own colours. */
  const planColours = async (data, plan, input, source, signal) => {
    if (plan.copyVideo || plan.mode === 'direct' || !needsFirstFrame(plan)) return plan;
    // It is only a better guess, so playback goes on without it.
    const { stdout } = await inspectWith(input,source,['-select_streams',String(plan.video.index),'-read_intervals','%+#1','-show_frames'],source.playlist?input.url:inputUrl(input.id),signal).catch(() => ({ stdout: '{}' }));
    const frame = JSON.parse(stdout).frames?.[0] ?? {};
    for (const name of ['color_space', 'color_primaries', 'color_transfer']) plan.video[name] ??= frame[name];
    plan.video.side_data_list = [...plan.video.side_data_list ?? [], ...frame.side_data_list ?? []];
    plan.video.firstFrame = true;
    // Reading the frame may have changed what the source says about seeking, so keep what the first plan knew.
    return createPlan(data, input, plan);
  };
  const probe = async (input, source, key, signal) => {
    if(probeCache.has(key)){const {data,...facts}=probeCache.get(key);Object.assign(source,facts);return data;}
    try {
      const inspect = address => inspectWith(input,source,['-show_streams','-show_format','-show_entries','program_stream=index'],address,signal);
      let result;
      try { result = await inspect(inputUrl(input.id)); }
      // FFmpeg opens a playlist by its own address, so that its headers go to the provider.
      catch (error) { if (!source.playlist || signal.aborted) throw error; await learnPartNames(); result = await inspect(input.url); }
      const data=JSON.parse(result.stdout);
      if (!data.streams?.some(stream => ['video','audio'].includes(stream.codec_type))) throw new Error('No media streams');
      if (!source.playlist) await source.checkRanges(signal);
      // A very short clip is often a "not ready yet" notice, which the video itself replaces later.
      if(Number(data.format?.duration)>30){
        if(probeCache.size>=8)probeCache.delete(probeCache.keys().next().value);
        probeCache.set(key,{data,seekable:source.seekable,playlist:source.playlist});
      }
      return data;
    } catch (error) {
      if (signal.aborted) throw new Error('Playback cancelled');
      const detail = String(error.stderr ?? '');
      const status = source.playlist && playlistStatus(detail);
      throw new Error(source.failure ?? (error.killed ? FAILURES.slow : status ? httpReason(status) : FAILURES.unreadable));
    }
  };

  const describe = (job, plan, url) => ({ id: job.id, url, duration: plan.duration, offset: job.segments[0]?.start ?? 0, position: job.begin, hasVideo: Boolean(plan.video), hasAudio: Boolean(plan.audio),
    audioTracks: describeAudio(plan), selectedAudioTrackId: plan.audio ? String(plan.audio.index) : null, mode: plan.mode, live: Boolean(job.source.playlist) && !plan.duration,
    subtitles: describeSubtitles(plan).map(track => ({ ...track, url: track.text && plan.mode !== 'direct' ? `${base}/session/${job.id}/subtitle${track.id}.vtt` : null })) });

  function convert(job, encoder) {
    const { plan, input } = job;
    const args = converterArgs(plan, {
      input: job.source.playlist ? input.url : inputUrl(job.id), network: networkArgs(input, job.source), encoder,
      position: job.start, channels: input.audioChannels,
      // A local username activates FFmpeg's automatic Expect: 100-continue
      // handshake on each upload. The random path token authorizes this endpoint.
      output: file => `http://producer@${address}/${producerSecret}/${job.id}/${file}`,
    });
    // A failed attempt can leave an empty segment behind.
    job.segments=[];job.sizes.clear();job.offset=null;
    const converting=Boolean(plan.video)&&!plan.copyVideo, hardware=converting&&encoder!=='libx264';
    const child=spawn(ffmpeg,args,{...TOOLS,stdio:['ignore','ignore','pipe']});job.process=child;job.encoder=plan.video?(converting?encoder:'copy'):null;
    let detail = '';
    child.stderr.setEncoding('utf8').on('data', text => { detail = (detail + text).slice(-4096); });
    child.on('error',()=>fail(job, FAILURES.start));
    child.on('close', async code => {
      if (job.process !== child || !jobs.has(job.id)) return;
      await job.uploads;
      if (job.failure || job.process !== child || !jobs.has(job.id)) return;
      // FFmpeg reports success when its input disappears, so ask the source first.
      if (job.source.failure) { fail(job, job.source.failure); return; }
      const produced = job.segments.at(-1)?.end > job.segments[0]?.start;
      if (code !== 0) {
        const status = job.source.playlist && playlistStatus(detail);
        if (status) { fail(job, httpReason(status)); return; }
        // Every system words a missing or busy encoder differently, so any early failure gets one try in software.
        if (hardware && !produced) { job.replacedEncoder = true; convert(job, 'libx264'); return; }
        if (hardware) hardwareFailed = true;
        // Some files cannot be copied as they are, such as H.264 in an AVI, but still convert.
        if (plan.copyVideo && (!produced || job.begin === null)) {
          if (!input.conversionEnabled) { fail(job, FAILURES.conversionOff); return; }
          const converted = { ...input, forceVideo: true };
          const next = await planColours(job.data, createPlan(job.data, converted, plan), converted, job.source, job.abort.signal);
          if (job.failure || job.process !== child || !jobs.has(job.id)) return;
          job.plan = next; convert(job, encoder); return;
        }
        fail(job, FAILURES.converter, true); return;
      }
      if (!produced) {
        // Pictures often stop a little before the sound, leaving nothing to convert at the very end.
        const earlier = Math.max(0, Math.min(job.start, plan.duration || job.start) - 10);
        if (!job.steppedBack && earlier < job.start) { job.steppedBack = true; job.start = earlier; convert(job, encoder); return; }
        fail(job, FAILURES.unreadable); return;
      }
      if (plan.duration && job.segments.at(-1).end < plan.duration - Math.max(30, plan.duration * 0.02)) { fail(job, FAILURES.short); return; }
      if (job.source.playlist && !plan.duration) { fail(job, 'The live stream stopped.', true); return; }
      job.finished = true; wake(job);
    });
  }

  const start = async (input, signal) => {
    const cancelled=()=>{if(signal.aborted||closed)throw new Error('Playback cancelled');};
    await cleared; cancelled();
    const id=input.id, key=JSON.stringify([input.url,input.headers]), path=join(directory,id);
    const source=createSource(input,{ stallMs }); inputs.set(id, source);
    let data, plan;
    try {
      data=await probe(input, source, key, signal); cancelled();
      if(uncopyable.has(key)&&input.conversionEnabled)input={...input,forceVideo:true};
      plan=createPlan(data,input,source);
      if (!input.conversionEnabled && plan.needsConversion) throw new Error(FAILURES.conversionOff);
      plan=await planColours(data,plan,input,source,signal); cancelled();
      for(const job of jobs.values())await stop(job);
      await mkdir(path,{recursive:true}).catch(error=>{throw new Error(outOfSpace(error)?FAILURES.disk:FAILURES.start);});
      if(signal.aborted||closed)await rm(path,{recursive:true,force:true});
      cancelled();
    } catch (error) { inputs.delete(id); throw error; }
    // Nothing waits between here and the job existing, so no stop can be missed.
    const position=source.playlist&&!plan.duration?0:input.position;
    // Every time here is a time in the film. The converter begins at `start` or the keyframe before it, which `offset` then records.
    const job={id,key,path,input,source,data,plan,idle:0,failure:null,retry:false,finished:false,process:null,encoder:null,abort:new AbortController(),waiters:new Set(),uploads:Promise.resolve(),
      start:position,offset:null,position,begin:null,segments:[],sizes:new Map(),subtitles:{}};
    jobs.set(id,job);
    if(plan.mode==='direct') {
      job.begin=plan.duration?Math.min(position,Math.max(0,plan.duration-1)):position;job.resourceId=randomUUID();resources.set(job.resourceId,{source,touched:Date.now()});
      return describe(job,plan,`${base}/resource/${job.resourceId}`);
    }
    const encoder=process.env.WADI_VIDEO_ENCODER ?? (process.platform==='darwin'?'h264_videotoolbox':'libx264');
    if(!ENCODERS.includes(encoder)){await stop(job);throw new Error('Unsupported WADI_VIDEO_ENCODER');}
    convert(job,hardwareFailed?'libx264':encoder);
    // Wait as long as something is still arriving, and no longer.
    let received=-1,quiet=0;
    const ticker=setInterval(()=>{
      const total=source.received+job.segments.length;
      quiet=total===received&&!job.source.playlist?quiet+1:0;received=total;
      if(quiet>=20||(job.waited=(job.waited??0)+1)>=90)fail(job,FAILURES.slow);
    },1000);
    try {
      for(;;){
        if(!jobs.has(id)||closed)throw new Error('Playback cancelled');
        if(job.failure){const reason=job.failure;await stop(job);throw new Error(reason);}
        const end=job.segments.at(-1)?.end;
        if(job.finished||end>position){
          // The real end can come a little before the reported length.
          job.begin=job.position=job.finished?Math.max(job.segments[0].start,Math.min(position,end-1)):position;
          job.idle=0;
          if(job.replacedEncoder)hardwareFailed=true;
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
    for(const job of jobs.values())if(job.begin!==null&&++job.idle>=MISSED_HEARTBEATS)void serialized(()=>stop(job));
    for(const [id,resource]of resources)if(Date.now()-resource.touched>3600000&&![...jobs.values()].some(job=>job.resourceId===id))resources.delete(id);
  },heartbeatMs);timer.unref();
  const ended={error:'Playback session ended',retry:true};
  /** A failure matters once the video already prepared has been watched. */
  const report=job=>{
    const failure=job.failure??(job.resourceId?job.source.failure:null);
    const watched=Boolean(job.resourceId)||ahead(job)<2;
    return { error:failure&&watched?failure:null, ...(failure&&watched&&job.retry?{retry:true}:{}), ...(job.source.reconnecting||failure&&!watched?{reconnecting:true}:{}) };
  };
  /** Ends every session, open or still opening, such as when the window showing them has crashed. */
  const stopAll=async()=>{for(const controller of opening.values())controller.abort();await Promise.all([...jobs.values()].map(stop));};
  return {
    command: async(action,payload)=>{
      if(action==='start'){
        if(closed)throw new Error('App is closing');
        const input=inputSchema.parse(payload),controller=new AbortController();opening.set(input.id,controller);
        return serialized(()=>start(input,controller.signal)).finally(()=>opening.delete(input.id));
      }
      if(action==='stop'){const id=z.string().uuid().parse(payload);opening.get(id)?.abort();return stop(jobs.get(id));}
      if(action==='progress') {
        const input=progressSchema.parse(payload);
        const job=jobs.get(input.id);
        if(!job)return ended;
        job.idle=0; job.position=input.position;
        await prune(job); wake(job);
        return report(job);
      }
      if(action==='status'){const job=jobs.get(z.string().uuid().parse(payload));if(!job)return ended;job.idle=0;return {...report(job),encoder:job.encoder};}
      if(action==='resource'){const input=sourceSchema.parse(payload);if(resources.size>=200)resources.delete(resources.keys().next().value);const id=randomUUID();resources.set(id,{source:createSource(input,{video:false}),touched:Date.now()});return `${base}/resource/${id}`;}
      throw new Error('Unknown media operation');
    },
    stopAll,
    close:async()=>{closed=true;clearInterval(timer);server.closeAllConnections();server.close();await stopAll();await operations;resources.clear();},
  };
}
