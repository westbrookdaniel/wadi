import { HomeSkeleton } from '@/components/status'
import { appBackground, appNavigation, appNavigationItem, appNavigationList, appPage, pagePadding } from '@/lib/styles'
import { cn } from '@/lib/utils'
import { navItems } from './nav-items'

/**
 * The app frame as plain HTML, on screen while the scripts load. It is hidden unless
 * bootScript finds a saved session, so visitors who need to sign in never see it.
 * A stream opened from a cold page gets the opening screen's own background instead.
 */
export function BootShell() {
  return <><div data-boot-player className="fixed inset-0 bg-[#0c0e12]" /><div data-boot-shell className={cn('min-h-svh', appBackground)}>
    <div className={appNavigation}>
      <nav className={appNavigationList} aria-hidden="true">
        {navItems.map(({ path, icon: Icon }) => <span key={path} data-boot-path={path} className={cn('inline-flex items-center justify-center', appNavigationItem)}><Icon /></span>)}
      </nav>
    </div>
    <main className={cn(appPage, pagePadding)} aria-busy="true" aria-label="Opening Wadi"><div data-boot-home><HomeSkeleton /></div></main>
  </div></>
}

/**
 * Runs before the first paint: applies the saved theme, and shows the frame when a session and
 * profile are saved. It reads only whether they exist. Keep it in step with app-store and device-store.
 */
export const bootScript = `(function(){try{
var root=document.documentElement,store=localStorage,device=(JSON.parse(store.getItem('wadi.device')||'{}').state)||{};
var dark=device.theme==='dark'||device.theme!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches;
root.classList.toggle('dark',dark);root.style.colorScheme=dark?'dark':'light';
var token=store.getItem('wadi.auth.token'),path=location.pathname,playback=/[?&]playback=([^&]+)/.exec(location.search);
if(!token||!store.getItem('wadi.auth.profile_id')||device.tvMode&&!playback)return;
if(device.askForProfile&&sessionStorage.getItem('wadi.profile.selected_token')!==token)return;
if(playback){if(sessionStorage.getItem('wadi.playback.'+store.getItem('wadi.auth.profile_id')+'.'+playback[1]))root.dataset.boot='player';return}
if(/^\\/(|home|search|watchlists|discover|movies|series|settings.*|media\\/.*)$/.test(path))root.dataset.boot=path==='/'||path==='/home'?'home':'app';
}catch(e){}})()`
