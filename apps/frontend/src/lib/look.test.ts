import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applySize, fitSize, pageZoom, sizes, sizeScript, sizesFor, themes, themeScript, zoomedQuery, type ThemeName } from './look'

const css = readFileSync('src/index.css', 'utf8')
/** A theme's colours as index.css gives them: the light or dark ones, and its own over those. */
function colours(theme: ThemeName): Record<string, string> {
  const read = (selector: string) => {
    const start = css.indexOf(`${selector} {`)
    expect(start, `${selector} is not in index.css`).toBeGreaterThan(-1)
    return Object.fromEntries([...css.slice(start, css.indexOf('}', start)).matchAll(/(--[\w-]+): ([^;]+);/g)].map(([, name, value]) => [name, value]))
  }
  const found = theme === 'light' ? read(':root, [data-theme="light"]') : theme === 'dark' ? read('.dark, [data-theme="dark"]') : { ...colours(theme === 'sand' ? 'light' : 'dark'), ...read(`[data-theme="${theme}"]`) }
  if (found['--primary-text'].startsWith('var')) found['--primary-text'] = found['--primary']
  return found
}
const channels = (hex: string) => (hex.length === 4 ? [...hex.slice(1)].map(digit => digit + digit) : hex.slice(1).match(/../g)!).slice(0, 3).map(pair => parseInt(pair, 16) / 255)
const light = (hex: string) => channels(hex).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0)
const contrast = (one: string, other: string) => { const [dark, bright] = [light(one), light(other)].sort((a, b) => a - b); return (bright + .05) / (dark + .05) }

const screenOf = (width: number, height: number, window = width) => { vi.stubGlobal('screen', { width, height }); vi.stubGlobal('innerWidth', window) }
const run = (script: string, device?: object) => { localStorage.clear(); if (device) localStorage.setItem('wadi.device', JSON.stringify({ state: device, version: 0 })); new Function(script)() }
const root = document.documentElement

beforeEach(() => { vi.stubGlobal('CSS', { supports: () => true }); vi.stubGlobal('matchMedia', () => ({ matches: true })); screenOf(1440, 900) })
afterEach(() => { applySize(100); document.head.innerHTML = ''; delete root.dataset.theme; root.className = ''; root.removeAttribute('style'); delete window.wadiRules; localStorage.clear(); vi.unstubAllGlobals() })

describe('themes', () => {
  it.each(Object.keys(themes) as ThemeName[])('%s has the same background everywhere and text that can be read', theme => {
    const colour = colours(theme), background = colour['--background']
    expect(channels(background)).toEqual(channels(themes[theme]))
    for (const name of ['--foreground', '--muted-foreground', '--primary-text'])
      for (const on of ['--background', '--sidebar', '--card', '--muted']) expect(contrast(colour[name], colour[on]), `${name} on ${on}`).toBeGreaterThanOrEqual(4.5)
    expect(contrast(colour['--primary-foreground'], colour['--primary'])).toBeGreaterThanOrEqual(4.5)
  })
  it('glow with one picture that a background can take, or the browser drops every other one with it', () => {
    const glows = [...css.matchAll(/--page-glow: ([^;]+);/g)].map(([, value]) => value)
    expect(glows).toHaveLength(1); expect(glows[0]).toMatch(/^radial-gradient\(.*\)$/)
  })
  it('are put on the page, with the colour of the browser’s bar, before anything else has loaded', () => {
    document.head.innerHTML = '<meta name="theme-color" content="#123456">'
    const bar = () => document.querySelector('meta')!.content
    run(themeScript, { theme: 'dusk' })
    expect(root.dataset.theme).toBe('dusk'); expect(root).toHaveClass('dark'); expect(root.style.colorScheme).toBe('dark'); expect(bar()).toBe(themes.dusk)
    run(themeScript, { theme: 'sand' })
    expect(root.dataset.theme).toBe('sand'); expect(root).not.toHaveClass('dark'); expect(bar()).toBe(themes.sand)
  })
  it('follow the system when nothing, or nothing that exists, was chosen', () => {
    for (const device of [undefined, { theme: 'system' }, { theme: 'constructor' }]) { run(themeScript, device); expect(root.dataset.theme).toBe('dark') }
    vi.stubGlobal('matchMedia', () => ({ matches: false })); run(themeScript); expect(root.dataset.theme).toBe('light')
    localStorage.setItem('wadi.device', '{broken'); new Function(themeScript)(); expect(root.dataset.theme).toBe('light')
  })
})

describe('sizes', () => {
  it('leave out what does not suit the screen', () => {
    expect(sizesFor(sizes)).toEqual([80, 90, 100, 110, 125, 150])
    // Phones, also on their side. A small one has no room for anything larger.
    screenOf(390, 844); expect(sizesFor(sizes)).toEqual([100, 110, 125])
    screenOf(844, 390); expect(sizesFor(sizes)).toEqual([100, 110, 125])
    screenOf(320, 568); expect(sizesFor(sizes)).toEqual([100])
    // A narrow window on a large screen, and a phone held close with two fingers.
    screenOf(1440, 900, 400); expect(sizesFor(sizes)).toEqual([80, 90, 100, 110, 125])
    screenOf(390, 844, 195); vi.stubGlobal('visualViewport', { scale: 2 }); expect(sizesFor(sizes)).toEqual([100, 110, 125])
    expect(fitSize(150, [100, 110, 125])).toBe(125); expect(fitSize(80, [100, 110])).toBe(100)
  })
  it('change breakpoints and window units with the page, and put them back', () => {
    document.head.innerHTML = '<style>.panel { height: 100vh; width: 30px } @media (max-width: 800px) { .panel { height: 45vh } }</style>'
    const [panel, phone] = document.styleSheets[0].cssRules as unknown as [CSSStyleRule, CSSMediaRule]
    const now = () => [panel.style.height, panel.style.width, phone.media.mediaText, (phone.cssRules[0] as CSSStyleRule).style.height]
    expect(applySize(150)).toBe(true)
    expect(now()).toEqual(['66.6667vh', '30px', '(max-width: 1200px)', '30vh'])
    expect(pageZoom()).toBe(1.5); expect(root.style.getPropertyValue('--zoom')).toBe('1.5'); expect(zoomedQuery('(max-width: 800px)')).toBe('(max-width: 1200px)')
    expect(applySize(150)).toBe(false)
    applySize(80); expect(now()).toEqual(['125vh', '30px', '(max-width: 640px)', '56.25vh'])
    applySize(100); expect(now()).toEqual(['100vh', '30px', '(max-width: 800px)', '45vh']); expect(pageZoom()).toBe(1)
  })
  it('are there before the first paint, as far as the screen allows', () => {
    run(sizeScript, { size: 90 }); expect(pageZoom()).toBe(.9)
    screenOf(390, 844); run(sizeScript, { size: 150 }); expect(pageZoom()).toBe(1.25)
    run(sizeScript, { size: 80 }); expect(pageZoom()).toBe(1)
  })
  it('stay as they are in a browser without zoom', () => {
    vi.stubGlobal('CSS', { supports: () => false })
    expect(applySize(150)).toBe(false); expect(pageZoom()).toBe(1)
  })
})
