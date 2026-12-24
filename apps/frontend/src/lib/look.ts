/** Every theme's page background, in step with index.css. */
export const themes = { light: '#ffffff', dark: '#0c0e12', black: '#000000', dusk: '#1a1326', oasis: '#0a1716', midnight: '#0b1020', sand: '#f6eddd' } as const
export type ThemeName = keyof typeof themes
export type Theme = ThemeName | 'system'

/** How large everything is drawn, in percent. */
export const sizes = [80, 90, 100, 110, 125, 150] as const
export type Size = typeof sizes[number]

declare global { interface Window { wadiRules?: Map<CSSRule, { text: string; scale: number }> } }

// The next three also run as text before anything else has loaded (see themeScript), so they use only what they are given.

/** Puts a saved theme on the page. Returns its background. */
export function applyTheme(theme: unknown, backgrounds: Record<string, string>) {
  const root = document.documentElement
  const name = typeof theme === 'string' && Object.keys(backgrounds).includes(theme) ? theme : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  const dark = name !== 'light' && name !== 'sand'
  root.dataset.theme = name
  root.classList.toggle('dark', dark)
  root.style.colorScheme = dark ? 'dark' : 'light'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', backgrounds[name])
  return backgrounds[name]
}

/** The sizes that suit this screen. On a phone smaller ones are too small to press, and the largest leave no room. */
export function sizesFor(all: readonly number[]) {
  const short = Math.min(screen.width || Infinity, screen.height || Infinity)
  // Pinching makes this smaller on an iPhone, and is no reason to change the size.
  const width = Math.min(short, (innerWidth || Infinity) * (window.visualViewport?.scale ?? 1))
  return all.filter(size => size === 100 || (size > 100 || short >= 600) && width / size * 100 >= 300)
}

/**
 * Draws the whole page at a size with CSS zoom. Zoom leaves the widths in media queries and units like `vh` alone,
 * so those are rewritten: at 150% a window has the layout of one two thirds as large. Returns whether anything changed.
 */
export function applySize(size: number) {
  const root = document.documentElement, scale = window.CSS?.supports?.('zoom', '1.1') ? size / 100 : 1
  const changed = scale !== Number(root.style.zoom || 1)
  if (!changed && scale === 1) return false
  root.style.zoom = scale === 1 ? '' : String(scale)
  root.style.setProperty('--zoom', String(scale))
  root.style.setProperty('--size', String(scale))
  const written = window.wadiRules ??= new Map<CSSRule, { text: string; scale: number }>()
  const scaled = (rule: CSSRule, text: string, lengths: RegExp, by: number) => {
    const old = written.get(rule) ?? { text, scale: 1 }
    if (old.scale === scale) return null
    const next = old.text.replace(lengths, (_, length: string, unit: string) => Number((Number(length) * by).toFixed(4)) + unit)
    if (next === old.text && old.scale === 1) return null
    written.set(rule, { text: old.text, scale })
    return next
  }
  const rewrite = (rules: CSSRuleList) => {
    for (const rule of rules as Iterable<CSSRule & { media?: MediaList; style?: CSSStyleDeclaration; cssRules?: CSSRuleList }>) {
      const media = rule.media && scaled(rule, rule.media.mediaText, /([\d.]+)(px|rem|em)\b/g, scale)
      if (media) rule.media!.mediaText = media
      const style = rule.style && scaled(rule, rule.style.cssText, /([\d.]+)([sdl]?v(?:w|h|min|max))\b/g, 1 / scale)
      if (style) rule.style!.cssText = style
      if (rule.cssRules) rewrite(rule.cssRules)
    }
  }
  for (const sheet of document.styleSheets) {
    // Another site's rules, which an extension may have added, cannot be read.
    try { rewrite(sheet.cssRules) } catch { /* Not ours. */ }
  }
  return changed
}

/** The largest of these that is no larger than what was chosen. */
export const fitSize = (size: number, fits: readonly number[]) => fits.findLast(value => value <= size) ?? 100

/** How much CSS zoom enlarges the page. What the pointer and getBoundingClientRect report is this many times a CSS pixel. */
export const pageZoom = () => typeof document === 'undefined' ? 1 : Number(document.documentElement.style.zoom || 1)

/** A media query as it has to be asked at the present size. */
export const zoomedQuery = (query: string) => query.replace(/([\d.]+)px/g, (_, length: string) => `${Number(length) * pageZoom()}px`)

const device = `var device={};try{device=JSON.parse(localStorage.getItem('wadi.device')||'{}').state||{}}catch(e){}`
/** Both run before the first paint: the theme in the head, the size once the styles are there, so that nothing is seen to change. */
export const themeScript = `(function(){${device}(${applyTheme})(device.theme,${JSON.stringify(themes)})})()`
export const sizeScript = `(function(){${device}var size=+device.size||100;if(size===100)return;var fits=(${sizesFor})(${JSON.stringify(sizes)}).filter(function(value){return value<=size});(${applySize})(fits.length?fits[fits.length-1]:100)})()`
