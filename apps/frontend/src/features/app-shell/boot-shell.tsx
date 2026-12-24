import { Fragment } from 'react'
import { HomeSkeleton } from '@/components/status'
import { appBackground, appBell, appNavigation, appNavigationItem, appNavigationList, appPage, pagePadding } from '@/lib/styles'
import { cn } from '@/lib/utils'
import { Bell, LayoutGrid } from 'lucide-react'
import { themeScript } from '@/lib/look'
import { pictureFile, profileColours, profilePictures, unknownColour } from '../../../shared/avatars.js'
import { navItems, PHONE_MIDDLE, shortcutPaths } from './nav-items'

/**
 * The app frame as plain HTML, on screen while the scripts load. It is hidden unless
 * bootScript finds a saved session, so visitors who need to sign in never see it.
 * A stream opened from a cold page gets the opening screen's own background instead.
 */
export function BootShell() {
  return <><div data-boot-player className="fixed inset-0 bg-[#0c0e12]" /><div data-boot-shell className={cn('min-h-svh', appBackground)}>
    <div className={appNavigation}>
      <div className={appBell} aria-hidden="true"><span className={cn('inline-flex items-center justify-center', appNavigationItem)}><Bell /></span></div>
      <nav className={appNavigationList} aria-hidden="true">
        {navItems.map(({ path, icon: Icon }, index) => <Fragment key={path}>
          {index === PHONE_MIDDLE ? <span className={cn('inline-flex items-center justify-center min-[801px]:hidden', appNavigationItem)}><LayoutGrid /></span> : null}
          <span data-boot-path={path} className={cn('relative inline-flex items-center justify-center', shortcutPaths.includes(path) && 'max-[800px]:hidden', appNavigationItem)}><Icon />{path === '/settings' ? <span className="absolute grid size-7 place-items-center rounded-full text-sm font-semibold text-white before:content-[var(--boot-letter)]" style={{ background: 'var(--boot-picture)' }} /> : null}</span>
        </Fragment>)}
      </nav>
    </div>
    <main className={cn(appPage, pagePadding)} aria-busy="true" aria-label="Opening Wadi"><div data-boot-home><HomeSkeleton /></div></main>
  </div></>
}

/**
 * Runs before the first paint: applies the saved theme, and shows the frame when a session and
 * profile are saved, without the bell when the last visit had none, or the sign-in pages' dark background without a session.
 * It reads only whether they exist, and from the last visit how the profile looks, for the frame to show it in place of the
 * icon as ProfileAvatar will.
 * It also goes back to the channel that was playing in another app when the phone closed Wadi, with Home
 * behind it. That is done here because Next puts back any address changed after it has started. Keep it in
 * step with app-store, device-store, playback-settings, opened-channel, last-visit and back.
 */
export const bootScript = `${themeScript};(function(){try{
var root=document.documentElement,store=localStorage,device=(JSON.parse(store.getItem('wadi.device')||'{}').state)||{};
var token=store.getItem('wadi.auth.token'),path=location.pathname,playback=/[?&]playback=([^&]+)/.exec(location.search);
var profile=store.getItem('wadi.auth.profile_id'),home=path==='/'||path==='/home';
if(!token)root.dataset.boot='auth';
if(!token||!profile)return;
if(home&&returns(profile))return;
if(device.askForProfile&&sessionStorage.getItem('wadi.profile.selected_token')!==token)return;
if(playback){if(sessionStorage.getItem('wadi.playback.'+profile+'.'+playback[1]))root.dataset.boot='player';return}
if(/^\\/(|home|search|watchlists|discover|movies|series|settings.*|media\\/.*)$/.test(path)){root.dataset.boot=home?'home':'app';
if(/"hidden":\\[[^\\]]*"new_episodes"/.test(store.getItem('wadi.last-visit')))root.dataset.bootBell='off'}
if(root.dataset.boot)picture(profile);
}catch(e){}
function picture(profile){try{
var visit=JSON.parse(store.getItem('wadi.last-visit'));if(visit.profileId!==profile)return;
var own=visit.entries.find(function(entry){return entry[0][0]==='profiles'})[2].find(function(item){return item.id===profile});
var shown=${JSON.stringify(Object.fromEntries(profilePictures.map(({ key, color }) => [key, `${color} url(${pictureFile(key)}) center/cover`])))}[own.avatar_key];
root.style.setProperty('--boot-picture',shown||own.theme_color||${JSON.stringify(Object.fromEntries(profileColours.map(({ key, color }) => [key, color])))}[own.avatar_key]||'${unknownColour}');
if(!shown&&!/^https?:/.test(own.avatar_key))root.style.setProperty('--boot-letter',JSON.stringify((Array.from(own.name.trim())[0]||'?').toUpperCase()));
}catch(e){}}
function returns(profile){try{
var last=JSON.parse(localStorage.getItem('wadi.last-channel')),now=Date.now()/1000,action=JSON.parse(localStorage.getItem('wadi.device.playback.v1')).stream_action;
if(last.profile!==profile||!last.channel||last.at>now||!(last.keep>now)||action!=='external'&&action!=='copy'||sessionStorage.getItem('wadi.channel.'+profile))return false;
history.pushState({__TSR_index:1,__TSR_key:'boot',trail:['/home?']},'','/channels/watch?channel='+encodeURIComponent(last.channel));
document.documentElement.dataset.boot='channel';return true;
}catch(e){return false}}})()`
