import { placeholderReason } from '../provider-status'
import type { PlayableStream } from '../types'
import { useDeviceStore } from '@/store/device-store'
import Hls from 'hls.js'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { z } from 'zod'
import { desktopBridge } from '@/lib/desktop'
import { initialPlayerState, type PlayerState } from './state'
import { normalizeLanguage } from './subtitle-utils'
const sessionSchema = z.object({ live:z.boolean().default(false),subtitles:z.array(z.object({id:z.string(),label:z.string(),language:z.string(),forced:z.boolean(),hearing:z.boolean().optional(),text:z.boolean(),url:z.string().nullable()})).default([]),id:z.string(),url:z.url(),duration:z.number(),offset:z.number(),position:z.number().optional(),hasVideo:z.boolean(),hasAudio:z.boolean(),audioTracks:z.array(z.object({id:z.string(),label:z.string(),language:z.string(),channels:z.number().optional(),kind:z.enum(['commentary','description']).optional()})),selectedAudioTrackId:z.string().nullable(),mode:z.enum(['direct','remux','audio','video']) })
// `retry` and `reconnecting` come from desktop versions that can tell a lost session from a bad source.
const reportSchema = z.object({ error:z.string().nullable(),retry:z.boolean().default(false),reconnecting:z.boolean().default(false) })
const hintsSchema = z.object({ proxyHeaders: z.object({ request:z.record(z.string(),z.string()).optional() }).optional() })
/** Codecs this computer decodes itself, so the desktop service can pass them on unconverted. */
function playableCodecs() {
  if (typeof MediaSource === 'undefined') return []
  return Object.entries({
    hevc: 'hvc1.1.6.L153.B0', 'hevc-10': 'hvc1.2.4.L153.B0', 'h264-10': 'avc1.6e0033',
    av1: 'av01.0.12M.08', 'av1-10': 'av01.0.12M.10', vp9: 'vp09.00.51.08', 'vp9-10': 'vp09.02.51.10',
  }).filter(([, codec]) => MediaSource.isTypeSupported(`video/mp4; codecs="${codec}"`)).map(([name]) => name)
}
/** Surround sound only where the current output has the speakers for it. */
function outputChannels() {
  if (typeof AudioContext === 'undefined') return 2
  const context = new AudioContext()
  const channels = context.destination.maxChannelCount
  void context.close()
  return channels >= 6 ? 6 : 2
}
// Electron puts its own words in front of errors that cross from the main process.
const plainMessage = (error: unknown) => error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '') : 'Could not open stream'

export function useDesktopPlayer({ audioLanguage = null, videoRef, source, hints, savedPosition, watched, onProgressCommit, onEnded, autoPlay = true, providerStream, onTeardown }: {
  audioLanguage?:string|null; onTeardown?:()=>void; providerStream?:PlayableStream; autoPlay?:boolean; videoRef:RefObject<HTMLVideoElement | null>; source?:string; hints:unknown; savedPosition:number; watched:boolean; onEnded?:()=>void; onProgressCommit:(position:number,duration:number)=>void
}) {
  const conversionEnabled = useDeviceStore(state => state.conversionEnabled)
  const provider=useRef(providerStream)
  useEffect(()=>{provider.current=providerStream},[providerStream])
  const [state,setState]=useState<PlayerState>(initialPlayerState)
  const stateRef=useRef(state)
  const position=useRef(watched?0:savedPosition)
  const restore=useRef(watched?0:savedPosition)
  const started=useRef(false)
  useEffect(()=>{restore.current=watched?0:savedPosition},[watched,savedPosition])
  const audio=useRef<string|null>(null)
  const language=useRef(audioLanguage)
  const sentLanguage=useRef(audioLanguage)
  useEffect(()=>{language.current=audioLanguage},[audioLanguage])
  const recoveries=useRef({count:0,at:0})
  const speed=useRef(1)
  const forceVideo=useRef(false)
  const playing=useRef(autoPlay)
  const autoPlayRef=useRef(autoPlay)
  useEffect(()=>{autoPlayRef.current=autoPlay},[autoPlay])
  const job=useRef<string|null>(null)
  const session=useRef<{offset:number;direct:boolean;placed:boolean;picture:boolean}|null>(null)
  const activeSource=useRef<string|null>(null)
  const endedCallback = useRef(onEnded)
  useEffect(() => { endedCallback.current = onEnded }, [onEnded])
  const teardown=useRef(onTeardown)
  useEffect(()=>{teardown.current=onTeardown},[onTeardown])
  const commit=useRef(onProgressCommit)
  const [generation,restart]=useState(0)
  const parsed=hintsSchema.safeParse(hints)
  const headers=JSON.stringify(parsed.success?parsed.data.proxyHeaders?.request??{}:{})
  useEffect(()=>{commit.current=onProgressCommit},[onProgressCommit])
  const update=useCallback((patch:Partial<PlayerState>)=>{
    stateRef.current={...stateRef.current,...patch}
    if(patch.status==='error'){
      playing.current=false
      stateRef.current.playing=false
    }
    setState(stateRef.current)
  },[])
  useEffect(()=>{
    const desktop=desktopBridge(),video=videoRef.current
    if(!desktop||!source||!video)return
    const sourceKey=JSON.stringify([source,headers])
    const sourceChanged=activeSource.current!==sourceKey
    if(sourceChanged){
      recoveries.current={count:0,at:0}
      // The saved preference can arrive before resume data makes the first
      // source available. Keep it for that initial launch; later sources must
      // discard track IDs belonging to the previous stream.
      if(activeSource.current!==null)audio.current=null
      activeSource.current=sourceKey;started.current=false;playing.current=autoPlayRef.current;forceVideo.current=false
    }
    if(!started.current){position.current=restore.current;started.current=true}
    let cancelled=false,hls:Hls|null=null
    const id=crypto.randomUUID()
    let heartbeat:ReturnType<typeof setInterval>|undefined
    let launchPosition=position.current
    let playable=false
    let offset=position.current,duration=0,lastCommit=0,lastHeartbeat=0
    let mode:string|undefined,live=false,broke=false
    const fail=(reason:string)=>{
      if(cancelled)return
      // Without a connection every source fails, so say that instead of blaming this one.
      const error=navigator.onLine?reason:'This computer is offline.'
      update({status:'error',error,playing:false,buffering:false,reconnecting:false})
    }
    /** Picks up at the same position without a failure on screen, unless that keeps happening. */
    const recover=()=>{
      const last=recoveries.current
      const count=Date.now()-last.at<60000?last.count+1:1
      if(count>2)return false
      recoveries.current={count,at:Date.now()}
      restart(n=>n+1)
      return true
    }
    const received=(value:unknown)=>{
      if(cancelled)return true
      const result=reportSchema.parse(value)
      if(result.error){
        const lost=result.retry||result.error==='Playback session ended'
        // Nobody is watching a paused video, so a new session can wait for play or a seek.
        if(lost&&!playing.current&&stateRef.current.status==='ready'){job.current=null;session.current=null}
        else if(!lost||!recover())fail(result.error)
        return true
      }
      if(result.reconnecting!==Boolean(stateRef.current.reconnecting))update({reconnecting:result.reconnecting})
      return false
    }
    const report=()=>{
      if(cancelled||job.current!==id)return
      lastHeartbeat=Date.now()
      void desktop.media('progress',{id,position:position.current}).then(received).catch(()=>fail('Local media service disconnected'))
    }
    /** The player gave up on what it was sent. The service knows whether the source is to blame. */
    const broken=()=>{
      if(cancelled||!mode||broke)return
      broke=true
      void desktop.media('status',id).catch(()=>({error:null})).then(value=>{
        if(received(value))return
        if(conversionEnabled&&mode!=='video'&&!forceVideo.current){forceVideo.current=true;restart(n=>n+1);return}
        if(conversionEnabled&&recover())return
        fail(conversionEnabled?'This video could not be decoded on this computer.':'This stream needs audio or video conversion. Enable conversion in device settings or choose another stream.')
      })
    }
    update({sourceUrl:source,status:'loading',error:null,hasFrame:false,buffering:false,reconnecting:false,playing:playing.current,currentTime:position.current,...(sourceChanged?{duration:0,hasVideo:false,hasAudio:false,audioTracks:[],selectedAudioTrackId:null,subtitleTracks:[],live:false}:{})})
    const sync=()=>{
      if(!playable)return
      // Until the start position is reached, the clock belongs to the lead-in before it.
      if(!session.current?.placed){
        if(video.currentTime<launchPosition-offset-.5)return
        if(session.current)session.current.placed=true
      }
      position.current=offset+video.currentTime
      update({currentTime:position.current,playing:!video.paused,volume:video.volume,muted:video.muted})
      if(Date.now()-lastHeartbeat>1000)report()
      if(Date.now()-lastCommit>10000){lastCommit=Date.now();commit.current(position.current,duration)}
    }
    const seeking=()=>{if(playable)update({hasFrame:false})}
    const waiting=()=>{if(playable&&!video.paused)update({buffering:true})}
    const flowing=()=>{if(stateRef.current.buffering)update({buffering:false})}
    const framed=()=>{if(playable && !stateRef.current.hasFrame && !video.seeking && video.readyState>=2)update({hasFrame:true})}
    // Chromium plays the sound alone when it cannot decode a picture, and reports no error.
    const pictured=()=>{if(session.current?.picture&&!video.videoWidth)broken()}
    video.addEventListener('loadeddata',pictured)
    video.addEventListener('seeking',seeking)
    for(const event of ['loadeddata','seeked','playing'])video.addEventListener(event,framed)
    video.addEventListener('error',broken)
    video.addEventListener('waiting',waiting)
    for(const event of ['playing','canplay','pause','seeked'])video.addEventListener(event,flowing)
    const ended=()=>{position.current=offset+video.currentTime;if(!live)playing.current=false;update({playing:playing.current,currentTime:position.current});commit.current(position.current,duration);
      // Reported lengths are often a little long, so allow what the desktop service allows.
      if(live){if(!recover())fail('The channel stopped sending video.')}
      else if(duration<=0||position.current>=duration-Math.max(30,duration*.02))endedCallback.current?.()
      else fail('The video stopped before the end.')}
    const playbackChanged=()=>{if(playable){playing.current=!video.paused;sync()}}
    video.addEventListener('play',playbackChanged);video.addEventListener('pause',playbackChanged);video.addEventListener('timeupdate',sync);video.addEventListener('volumechange',sync);video.addEventListener('ended',ended)
    sentLanguage.current=language.current
    void desktop.media('start',{id,url:source,headers:JSON.parse(headers),position:position.current,audio:audio.current,audioLanguage:language.current,audioChannels:outputChannels(),canPlay:playableCodecs(),speed:speed.current,forceVideo:conversionEnabled && forceVideo.current,conversionEnabled}).then(async value=>{
      const result=sessionSchema.parse(value)
      if(cancelled){await desktop.media('stop',id);return}
      const placeholder = useDeviceStore.getState().detectPlaceholderClips ? placeholderReason(provider.current, result.duration) : null
      if (placeholder) { await desktop.media('stop', id); throw new Error(placeholder) }
      job.current=id;offset=result.offset;launchPosition=result.position??launchPosition;duration=result.duration;mode=result.mode
      live=result.live;session.current={offset,direct:result.mode==='direct',placed:live,picture:result.hasVideo}
      const ready=()=>{
        if(cancelled)return
        playable=true;update({status:'ready'});report()
        if(playing.current)void video.play().catch(()=>{if(!cancelled){playing.current=false;update({playing:false})}})
      }
      audio.current=result.selectedAudioTrackId
      update({duration,hasVideo:result.hasVideo,hasAudio:result.hasAudio,audioTracks:result.audioTracks,selectedAudioTrackId:result.selectedAudioTrackId,subtitleTracks:result.subtitles,live:result.live,warning:null})
      video.volume=stateRef.current.volume;video.muted=stateRef.current.muted;video.defaultPlaybackRate=speed.current;video.playbackRate=speed.current
      if (result.mode === 'direct') {
        video.src=result.url
        video.onloadedmetadata=()=>{video.currentTime=launchPosition;ready()}
      } else {
      // The session begins at the keyframe before the position, so skip the lead-in.
      hls=new Hls({startPosition:result.live?0:Math.max(0,launchPosition-offset),liveSyncDurationCount:1,liveMaxLatencyDurationCount:Infinity,maxBufferLength:20,backBufferLength:20,enableWorker:true})
      hls.on(Hls.Events.MANIFEST_PARSED,ready)
      hls.on(Hls.Events.ERROR,(_event,data)=>{if(data.fatal)broken()})
      hls.loadSource(result.url);hls.attachMedia(video)
      }
      heartbeat=setInterval(report,5000)
    }).catch(error=>fail(plainMessage(error)))
    return ()=>{
      // Removing the source blanks the video element, so copy its picture first.
      teardown.current?.()
      cancelled=true;playable=false;video.removeEventListener('error',broken);video.removeEventListener('loadeddata',pictured);video.removeEventListener('waiting',waiting);for(const event of ['playing','canplay','pause','seeked'])video.removeEventListener(event,flowing);video.removeEventListener('seeking',seeking);for(const event of ['loadeddata','seeked','playing'])video.removeEventListener(event,framed);clearInterval(heartbeat);hls?.destroy();video.onloadedmetadata=null;video.pause();video.removeAttribute('src');video.load()
      video.removeEventListener('play',playbackChanged);video.removeEventListener('pause',playbackChanged);video.removeEventListener('timeupdate',sync);video.removeEventListener('volumechange',sync);video.removeEventListener('ended',ended)
      if(id){void desktop.media('stop',id).catch(()=>{});if(job.current===id){job.current=null;session.current=null}}
      if(duration)commit.current(position.current,duration)
    }
  },[source,headers,generation,videoRef,update,conversionEnabled])
  const pause=useCallback((_commit=false)=>{
    void _commit
    playing.current=false
    videoRef.current?.pause()
    update({playing:false})
    commit.current(position.current,stateRef.current.duration)
  },[videoRef,update])
  const play=useCallback(async()=>{
    playing.current=true
    if(stateRef.current.duration>0 && position.current>=stateRef.current.duration){
      position.current=0
      update({currentTime:0,playing:true})
      restart(n=>n+1)
      return
    }
    if(stateRef.current.status==='loading')update({playing:true})
    if(job.current && stateRef.current.status==='ready' && videoRef.current){
      const id=job.current
      // A restart also rejects this. It carries the intent on to the new session.
      try {await videoRef.current.play()} catch {if(job.current===id){playing.current=false;update({playing:false})}}
    } else if(stateRef.current.status!=='loading') restart(n=>n+1)
  },[videoRef,update])
  const seek=useCallback(async(seconds:number,_commit=false)=>{
    void _commit
    if(stateRef.current.live)return
    const target=Math.max(0,Math.min(seconds,stateRef.current.duration||seconds))
    const video=videoRef.current, current=session.current
    // An outro can end at the exact runtime. Do not start an empty conversion.
    if(stateRef.current.duration>0 && target>=stateRef.current.duration){
      playing.current=false
      video?.pause()
      position.current=target
      update({currentTime:target,playing:false})
      commit.current(target,stateRef.current.duration)
      endedCallback.current?.()
      return
    }
    position.current=target
    update({currentTime:target})
    commit.current(target,stateRef.current.duration)
    if(video && current){
      const local=target-current.offset
      let buffered=current.direct
      for(let i=0;i<video.buffered.length;i++)if(local>=video.buffered.start(i)&&local<video.buffered.end(i))buffered=true
      if(buffered){current.placed=true;video.currentTime=local;return}
    }
    restart(n=>n+1)
  },[videoRef,update])
  const setAudioTrack=useCallback((id:string|null)=>{if(id!==audio.current){audio.current=id;restart(n=>n+1)}},[])
  // The saved language can arrive after the first source was asked for.
  useEffect(()=>{
    if(state.status!=='ready'||!audioLanguage||audioLanguage===sentLanguage.current)return
    sentLanguage.current=audioLanguage
    const spoken=(track?:{language:string})=>normalizeLanguage(track?.language??'')===normalizeLanguage(audioLanguage)
    const {audioTracks}=stateRef.current
    if(spoken(audioTracks.find(track=>track.id===audio.current)))return
    // The desktop service picks between several in one language, leaving commentary for last.
    if(audioTracks.some(spoken))setAudioTrack(null)
  },[state.status,audioLanguage,setAudioTrack])
  // MediaSource reload resets playbackRate to defaultPlaybackRate. Keep both
  // synchronized so audio switches and unbuffered seeks retain the chosen rate.
  const setPlaybackSpeed=useCallback((value:number)=>{if(value!==speed.current){speed.current=value;if(videoRef.current){videoRef.current.defaultPlaybackRate=value;videoRef.current.playbackRate=value;}update({playbackSpeed:value})}},[videoRef,update])
  const setVolume=useCallback((value:number)=>{const volume=Math.min(1,Math.max(0,value));if(videoRef.current){videoRef.current.volume=volume;videoRef.current.muted=volume===0}update({volume,muted:volume===0})},[videoRef,update])
  const toggleMute=useCallback(()=>{const muted=!stateRef.current.muted;if(videoRef.current)videoRef.current.muted=muted;update({muted})},[videoRef,update])
  const toggle=useCallback(()=>{if(stateRef.current.playing)pause(true);else void play()},[pause,play])
  const retry=useCallback(()=>{forceVideo.current=false;recoveries.current={count:0,at:0};playing.current=true;restart(n=>n+1)},[])
  useEffect(()=>{
    if(state.error!=='This computer is offline.')return
    window.addEventListener('online',retry)
    return()=>window.removeEventListener('online',retry)
  },[state.error,retry])
  return {state,play,pause,seek,setVolume,setAudioTrack,setPlaybackSpeed,toggleMute,toggle,retry}
}
