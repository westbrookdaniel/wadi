import { placeholderReason } from '../provider-status'
import { useDeviceStore } from '@/store/device-store'
import Hls from 'hls.js'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { z } from 'zod'
import { desktopBridge } from '@/lib/desktop'
import { initialPlayerState, type PlayerState } from './state'
const sessionSchema = z.object({ id:z.string(),url:z.url(),duration:z.number(),offset:z.number(),hasVideo:z.boolean(),hasAudio:z.boolean(),audioTracks:z.array(z.object({id:z.string(),label:z.string(),language:z.string()})),selectedAudioTrackId:z.string().nullable(),mode:z.enum(['direct','remux','audio','video']) })
const hintsSchema = z.object({ proxyHeaders: z.object({ request:z.record(z.string(),z.string()).optional() }).optional() })
export function useDesktopPlayer({ videoRef, source, hints, savedPosition, watched, onProgressCommit, onEnded, autoPlay = true, providerStream, onTeardown }: {
  onTeardown?:()=>void; providerStream?:unknown; autoPlay?:boolean; videoRef:RefObject<HTMLVideoElement | null>; source?:string; hints:unknown; savedPosition:number; watched:boolean; onEnded?:()=>void; onProgressCommit:(position:number,duration:number)=>void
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
  const speed=useRef(1)
  const forceVideo=useRef(false)
  const playing=useRef(autoPlay)
  const autoPlayRef=useRef(autoPlay)
  useEffect(()=>{autoPlayRef.current=autoPlay},[autoPlay])
  const job=useRef<string|null>(null)
  const session=useRef<{offset:number;direct:boolean}|null>(null)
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
    const launchPosition=position.current
    let playable=false
    let offset=position.current,duration=0,lastCommit=0,lastHeartbeat=0
    const report=()=>{
      if(cancelled||job.current!==id)return
      lastHeartbeat=Date.now()
      void desktop.media('progress',{id,position:position.current}).then(value=>{
        if(cancelled)return
        const result=z.object({error:z.string().nullable()}).parse(value)
        if(result.error)update({status:'error',error:result.error,playing:false})
      }).catch(()=>{if(!cancelled)update({status:'error',error:'Local media service disconnected'})})
    }
    update({sourceUrl:source,status:'loading',error:null,hasFrame:false,playing:playing.current,currentTime:position.current,...(sourceChanged?{duration:0,hasVideo:false,hasAudio:false,audioTracks:[],selectedAudioTrackId:null}:{})})
    const sync=()=>{
      if(!playable)return
      position.current=offset+video.currentTime
      update({currentTime:position.current,playing:!video.paused,volume:video.volume,muted:video.muted})
      if(Date.now()-lastHeartbeat>1000)report()
      if(Date.now()-lastCommit>10000){lastCommit=Date.now();commit.current(position.current,duration)}
    }
    const seeking=()=>{if(playable)update({hasFrame:false})}
    const framed=()=>{if(playable && !stateRef.current.hasFrame && !video.seeking && video.readyState>=2)update({hasFrame:true})}
    video.addEventListener('seeking',seeking)
    for(const event of ['loadeddata','seeked','playing'])video.addEventListener(event,framed)
    const failed=()=>{if(!cancelled)update({status:'error',error:conversionEnabled ? 'Playback failed. Retry with full conversion or choose another stream.' : 'Playback failed. Enable audio and video conversion in device settings or choose another stream.'})}
    video.addEventListener('error',failed)
    const ended=()=>{position.current=offset+video.currentTime;playing.current=false;update({playing:false,currentTime:position.current});commit.current(position.current,duration);if(duration>0 && position.current>=duration-2)endedCallback.current?.()}
    const playbackChanged=()=>{if(playable){playing.current=!video.paused;sync()}}
    video.addEventListener('play',playbackChanged);video.addEventListener('pause',playbackChanged);video.addEventListener('timeupdate',sync);video.addEventListener('volumechange',sync);video.addEventListener('ended',ended)
    void desktop.media('start',{id,url:source,headers:JSON.parse(headers),position:position.current,audio:audio.current,speed:speed.current,forceVideo:conversionEnabled && forceVideo.current,conversionEnabled}).then(async value=>{
      const result=sessionSchema.parse(value)
      if(cancelled){await desktop.media('stop',id);return}
      const placeholder = useDeviceStore.getState().detectPlaceholderClips ? placeholderReason(provider.current, result.duration) : null
      if (placeholder) { await desktop.media('stop', id); throw new Error(placeholder) }
      job.current=id;offset=result.offset;duration=result.duration
      session.current={offset,direct:result.mode==='direct'}
      const ready=()=>{
        if(cancelled)return
        playable=true;update({status:'ready'});report()
        if(playing.current)void video.play().catch(()=>{if(!cancelled){playing.current=false;update({playing:false})}})
      }
      audio.current=result.selectedAudioTrackId
      update({duration,hasVideo:result.hasVideo,hasAudio:result.hasAudio,audioTracks:result.audioTracks,selectedAudioTrackId:result.selectedAudioTrackId,warning:null})
      video.volume=stateRef.current.volume;video.muted=stateRef.current.muted;video.defaultPlaybackRate=speed.current;video.playbackRate=speed.current
      if (result.mode === 'direct') {
        video.src=result.url
        video.onloadedmetadata=()=>{video.currentTime=launchPosition;ready()}
      } else {
      hls=new Hls({startPosition:0,liveSyncDurationCount:1,liveMaxLatencyDurationCount:Infinity,maxBufferLength:20,backBufferLength:20,enableWorker:true})
      hls.on(Hls.Events.MANIFEST_PARSED,ready)
      hls.on(Hls.Events.ERROR,(_event,data)=>{if(data.fatal){update({status:'error',error:'This stream could not play. Retry with full conversion or choose another stream.'});}})
      hls.loadSource(result.url);hls.attachMedia(video)
      }
      heartbeat=setInterval(report,5000)
    }).catch(error=>{if(!cancelled)update({status:'error',error:error instanceof Error?error.message:'Could not open stream'})})
    return ()=>{
      // Removing the source blanks the video element, so copy its picture first.
      teardown.current?.()
      cancelled=true;playable=false;video.removeEventListener('error',failed);video.removeEventListener('seeking',seeking);for(const event of ['loadeddata','seeked','playing'])video.removeEventListener(event,framed);clearInterval(heartbeat);hls?.destroy();video.onloadedmetadata=null;video.pause();video.removeAttribute('src');video.load()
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
      if(buffered){video.currentTime=local;return}
    }
    restart(n=>n+1)
  },[videoRef,update])
  const setAudioTrack=useCallback((id:string|null)=>{if(id!==audio.current){audio.current=id;restart(n=>n+1)}},[])
  // MediaSource reload resets playbackRate to defaultPlaybackRate. Keep both
  // synchronized so audio switches and unbuffered seeks retain the chosen rate.
  const setPlaybackSpeed=useCallback((value:number)=>{if(value!==speed.current){speed.current=value;if(videoRef.current){videoRef.current.defaultPlaybackRate=value;videoRef.current.playbackRate=value;}update({playbackSpeed:value})}},[videoRef,update])
  const setVolume=useCallback((value:number)=>{const volume=Math.min(1,Math.max(0,value));if(videoRef.current){videoRef.current.volume=volume;videoRef.current.muted=volume===0}update({volume,muted:volume===0})},[videoRef,update])
  const toggleMute=useCallback(()=>{const muted=!stateRef.current.muted;if(videoRef.current)videoRef.current.muted=muted;update({muted})},[videoRef,update])
  const toggle=useCallback(()=>{if(stateRef.current.playing)pause(true);else void play()},[pause,play])
  const retry=useCallback(()=>{forceVideo.current=true;playing.current=true;restart(n=>n+1)},[])
  return {state,play,pause,seek,setVolume,setAudioTrack,setPlaybackSpeed,toggleMute,toggle,retry}
}
