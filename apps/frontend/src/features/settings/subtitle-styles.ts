import type { SubtitleStyle } from '@/api/types'
import type { SubtitleAppearance } from '@/features/media/detail/player/caption-style'

export const subtitleSizes = [['0.9', 'Small'], ['1.15', 'Medium'], ['1.5', 'Large'], ['2', 'Huge']] as const
export const subtitleLooks = {
  outline: { label: 'Outline', values: { subtitle_outline_style: 'outline', subtitle_outline_width: 1.5, subtitle_background_opacity: 0 } },
  shadow: { label: 'Shadow', values: { subtitle_outline_style: 'shadow', subtitle_outline_width: 1.5, subtitle_background_opacity: 0 } },
  box: { label: 'Box', values: { subtitle_outline_width: 0, subtitle_background_color: '#000000', subtitle_background_opacity: 0.75 } },
} satisfies Record<string, { label: string; values: Partial<SubtitleStyle> }>
export type SubtitleLook = keyof typeof subtitleLooks
export const subtitleColours = [['#ffffff', 'White'], ['#f5dc6e', 'Yellow'], ['#9fd8f0', 'Blue'], ['#b7e3a1', 'Green']] as const

const same = (a: unknown, b: unknown) => String(a).toLowerCase() === String(b).toLowerCase()
export const looks = Object.keys(subtitleLooks) as SubtitleLook[]
/** Only an exact match; anything in between is the person's own mix. */
export const currentLook = (style: SubtitleStyle) => looks.find(id => Object.entries(subtitleLooks[id].values).every(([key, value]) => same(style[key as keyof SubtitleStyle], value))) ?? null
export const sizeLabel = (style: SubtitleStyle) => subtitleSizes.find(([value]) => Number(value) === style.subtitle_size)?.[1] ?? 'Custom size'
export const isColour = (value: string) => /^#([\da-f]{3}){1,2}$/i.test(value)

export const appearance = (style: SubtitleStyle): SubtitleAppearance => ({
  subtitleSize: style.subtitle_size, subtitleTextColor: style.subtitle_text_color, subtitleBackgroundColor: style.subtitle_background_color,
  subtitleBackgroundOpacity: style.subtitle_background_opacity, subtitleOutlineColor: style.subtitle_outline_color, subtitleOutlineWidth: style.subtitle_outline_width,
  subtitleOutlineStyle: style.subtitle_outline_style, subtitleFontFamily: style.subtitle_font_family,
})
/** The other way round. */
export const styleOf = (value: SubtitleAppearance): SubtitleStyle => ({
  subtitle_size: value.subtitleSize, subtitle_text_color: value.subtitleTextColor, subtitle_background_color: value.subtitleBackgroundColor,
  subtitle_background_opacity: value.subtitleBackgroundOpacity, subtitle_outline_color: value.subtitleOutlineColor, subtitle_outline_width: value.subtitleOutlineWidth,
  subtitle_outline_style: value.subtitleOutlineStyle, subtitle_font_family: value.subtitleFontFamily,
})
