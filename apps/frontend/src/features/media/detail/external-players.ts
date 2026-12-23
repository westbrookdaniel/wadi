import { desktopBridge } from '@/lib/desktop'
import type { PlaybackPreferences } from '@/api/types'
// Preset identities/platforms follow Stremio Web's EXTERNAL_PLAYERS list.
// Link formats are implemented from Stremio core's deep-link protocol examples.
export const externalPlayers = [
  {id:'choose',label:'Choose an app',platforms:'Android'},
  {id:'vlc',label:'VLC',platforms:'iOS, visionOS, Android, Windows'},
  {id:'mpv',label:'MPV',platforms:'macOS'},
  {id:'iina',label:'IINA',platforms:'macOS'},
  {id:'mxplayer',label:'MX Player',platforms:'Android'},
  {id:'justplayer',label:'Just Player',platforms:'Android'},
  {id:'outplayer',label:'Outplayer',platforms:'iOS, visionOS'},
  {id:'moonplayer',label:'Moonplayer',platforms:'visionOS'},
  {id:'cineultra',label:'CineUltra',platforms:'visionOS'},
  {id:'infuse',label:'Infuse',platforms:'iOS, visionOS, macOS'},
  {id:'vidhub',label:'VidHub',platforms:'iOS'},
  {id:'m3u',label:'M3U playlist',platforms:'Download for any compatible player'},
  {id:'custom',label:'Custom',platforms:'Use your own URL template'},
]
export function validCustomTemplate(value:string) {
  return /^[a-z][a-z\d+.-]*:/i.test(value) && value.includes('{url}') && !/^(javascript|data|vbscript|file|shell|powershell|cmd|ms-settings):/i.test(value)
}
const isAndroid=()=>/Android/i.test(navigator.userAgent)
const isAppleTouch=()=>/iPhone|iPad|iPod|Vision/i.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1
/** Another app covers Wadi here. On a computer the two sit side by side. */
export const isHandheld=()=>!desktopBridge()&&(isAndroid()||isAppleTouch())
/** Null where Wadi can't know which app it is. */
export function externalPlayerName(preferences:PlaybackPreferences) {
  const player=externalPlayers.find(item=>item.id===preferences.external_player_preset)
  return player&&!['choose','custom','m3u'].includes(player.id)?player.label:null
}
/** Whether `startAt` changes anything for this player. */
export function startsPartway(preferences:PlaybackPreferences) {
  const sample='https://example.invalid/video'
  return externalPlayerLink(sample,preferences,60)!==externalPlayerLink(sample,preferences)
}
/**
 * `startAt` is where to begin, in seconds. Without it the player decides, which lets it use a place it remembers.
 * Only players that document it get one. IINA's `mpv_start` is left out: it stays set for the next video in that window, whoever opened it.
 */
export function externalPlayerLink(source:string,preferences:PlaybackPreferences,startAt?:number) {
  const preset=preferences.external_player_preset??'custom'
  const encoded=encodeURIComponent(source)
  if(preset==='custom')return validCustomTemplate(preferences.external_player_template)?preferences.external_player_template.replaceAll('{url}',encoded):null
  if(preset==='m3u')return null
  const url=new URL(source)
  if(!['http:','https:'].includes(url.protocol))return null
  const seconds=startAt===undefined?undefined:Math.floor(startAt)
  const place=seconds===undefined?'':`&position=${seconds}`
  const intent=(packageName?:string,extra='')=>`intent://${source.replace(/^https?:\/\//,'').replaceAll('#','%23')}#Intent;${packageName?`package=${packageName};`:''}type=video/*;scheme=${url.protocol.slice(0,-1)};${extra}end`
  const milliseconds=seconds===undefined?'':`i.position=${seconds*1000};`
  switch(preset){
    case 'choose':return intent()
    case 'vlc':return isAndroid()?intent('org.videolan.vlc',seconds===0?'B.from_start=true;':milliseconds):isAppleTouch()?`vlc-x-callback://x-callback-url/stream?url=${encoded}`:`vlc://${source}`
    case 'mxplayer':return intent('com.mxtech.videoplayer.ad',milliseconds)
    case 'justplayer':return intent('com.brouken.player',milliseconds)
    case 'mpv':return `mpv://${source}`
    case 'iina':return `iina://weblink?url=${encoded}`
    case 'outplayer':return source.replace(/^https?:\/\//,'outplayer://')
    case 'moonplayer':return `moonplayer://open?url=${source}`
    case 'cineultra':return `cineultra://playback?url=${encoded}`
    case 'infuse':return `infuse://x-callback-url/play?url=${encoded}${place}`
    case 'vidhub':return `open-vidhub://x-callback-url/${place?'play':'open'}?url=${encoded}${place}`
    default:return null
  }
}
export async function openExternalPlayback(source:string,preferences:PlaybackPreferences,startAt?:number) {
  if(preferences.external_player_preset==='m3u'){
    if(/[\r\n]/.test(source)||!/^https?:\/\//i.test(source))throw new Error('A playlist needs a direct HTTP stream')
    const url=URL.createObjectURL(new Blob([`#EXTM3U\n${source}\n`],{type:'audio/x-mpegurl'}))
    const link=document.createElement('a');link.href=url;link.download='wadi-stream.m3u';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);return
  }
  const url=externalPlayerLink(source,preferences,startAt)
  if(!url)throw new Error('Choose another player or update your custom template in Settings')
  const desktop=desktopBridge()
  // The system's own message, or the browser's, can repeat the private link.
  try{if(desktop)await desktop.openExternal(url);else window.location.assign(url)}catch{throw new Error('Could not open that player. Check that it is installed, or choose another one in Settings.')}
}
