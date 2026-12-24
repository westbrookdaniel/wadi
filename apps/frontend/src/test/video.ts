import { vi } from 'vitest'

/** Gives video elements a working clock, which jsdom leaves out. Every file loads at once and holds one buffered stretch of the whole film. */
export function fakeVideo({ duration = 1000, playable = true } = {}) {
  const media = HTMLMediaElement.prototype
  const kept = ['src', 'currentTime', 'duration', 'paused', 'readyState', 'buffered', 'played', 'error'].map(name => [name, Object.getOwnPropertyDescriptor(media, name)] as const)
  const state = new WeakMap<HTMLMediaElement, { src: string; time: number; paused: boolean; played?: number }>()
  const of = (element: HTMLMediaElement) => { const known = state.get(element) ?? { src: '', time: 0, paused: true }; state.set(element, known); return known }
  const tell = (element: HTMLMediaElement, ...events: string[]) => { for (const event of events) element.dispatchEvent(new Event(event)) }
  const fake = {
    /** Every link an element was given, and every time it was moved to. */
    sources: vi.fn<(url: string) => void>(), positions: vi.fn<(seconds: number) => void>(),
    play: vi.fn(async (element: HTMLMediaElement) => { of(element).paused = false; tell(element, 'play', 'playing') }),
    /** Says how many seconds an element has really played. */
    played(element: HTMLMediaElement, seconds: number) { of(element).played = seconds },
    restore() { for (const [name, property] of kept) if (property) Object.defineProperty(media, name, property); else Reflect.deleteProperty(media, name); vi.restoreAllMocks() },
  }
  const define = (name: string, get: (element: HTMLMediaElement) => unknown, set?: (element: HTMLMediaElement, value: never) => void) =>
    Object.defineProperty(media, name, { configurable: true, get() { return get(this) }, set(value) { set?.(this, value as never) } })
  define('src', element => of(element).src, (element, url: string) => {
    Object.assign(of(element), { src: url, time: 0, paused: true, played: 0 }); fake.sources(url)
    queueMicrotask(() => { if (of(element).src === url) tell(element, ...playable ? ['loadedmetadata', 'loadeddata', 'canplay'] : ['error']) })
  })
  define('currentTime', element => of(element).time, (element, seconds: number) => { of(element).time = seconds; fake.positions(seconds); tell(element, 'seeking', 'seeked', 'timeupdate') })
  define('duration', element => of(element).src ? duration : NaN)
  define('paused', element => of(element).paused)
  define('readyState', element => of(element).src ? 4 : 0)
  define('buffered', element => ({ length: of(element).src ? 1 : 0, start: () => 0, end: () => duration }))
  define('played', element => ({ length: 1, start: () => 0, end: () => of(element).played ?? 0 }))
  define('error', element => !playable && of(element).src ? { code: 4 } : null)
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1280)
  vi.spyOn(media, 'canPlayType').mockReturnValue('probably')
  vi.spyOn(media, 'load').mockImplementation(function (this: HTMLMediaElement) { if (!this.hasAttribute('src')) of(this).src = '' })
  vi.spyOn(media, 'play').mockImplementation(function (this: HTMLMediaElement) { return fake.play(this) })
  vi.spyOn(media, 'pause').mockImplementation(function (this: HTMLMediaElement) { if (of(this).paused) return; of(this).paused = true; tell(this, 'pause') })
  return fake
}
