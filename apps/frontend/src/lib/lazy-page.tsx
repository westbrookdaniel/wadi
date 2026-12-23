import { lazy, type ComponentType } from 'react'

const RELOADED_KEY = 'wadi.reloaded-builds'

/** Allows one reload for each build in a tab. Without storage to remember it there is no reload, so it can never loop. */
function mayReload() {
  try {
    const build = (window as { __NEXT_DATA__?: { buildId?: string } }).__NEXT_DATA__?.buildId ?? 'app'
    const builds = (sessionStorage.getItem(RELOADED_KEY) ?? '').split(' ')
    if (!navigator.onLine || builds.includes(build)) return false
    sessionStorage.setItem(RELOADED_KEY, [...builds, build].join(' ').trim())
    return (sessionStorage.getItem(RELOADED_KEY) ?? '').split(' ').includes(build)
  } catch { return false }
}

/** A page in its own file. Call `preload` early so opening it never waits. */
export function lazyPage<Props extends object>(load: () => Promise<ComponentType<Props>>) {
  let page: Promise<{ default: ComponentType<Props> }> | undefined
  const preload = () => page ??= load().then(component => ({ default: component }), error => { page = undefined; throw error })
  const Page = lazy(() => preload().catch((error: unknown) => {
    // A new release removes the files this tab was built with. Loading the page again picks up the new ones.
    if (!mayReload()) throw error
    location.reload()
    return new Promise<never>(() => {})
  }))
  return Object.assign(Page, { preload })
}
