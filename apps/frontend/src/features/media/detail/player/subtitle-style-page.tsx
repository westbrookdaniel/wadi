import { Link } from '@tanstack/react-router'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronRight, Settings2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { SettingsSelect } from '@/components/ui/settings-select'
import { Choices, Segmented } from '@/features/settings/controls'
import { appearance, currentLook, looks, sizeLabel, styleOf, subtitleColours, subtitleLooks, subtitleSizes } from '@/features/settings/subtitle-styles'
import type { LocalPlaybackState } from './state'

const fonts = [['sans-serif', 'Sans'], ['serif', 'Serif'], ['monospace', 'Monospace'], ['system-ui', 'System']]
/** Pixels for one press. */
const step = 20
const furthest = { left: -100, right: 100, down: -40, up: 200 }

/** Changes this title's captions, which show each change on the video. */
export function StylePage({ value, onChange, onReset }: { value: LocalPlaybackState; onChange: (patch: Partial<LocalPlaybackState>) => void; onReset?: () => void }) {
  const style = styleOf(value), look = currentLook(style), colour = style.subtitle_text_color.toLowerCase()
  const size = subtitleSizes.find(([amount]) => Number(amount) === style.subtitle_size)?.[0] ?? null
  const colours = subtitleColours.some(([value]) => value === colour) ? subtitleColours : [...subtitleColours, [colour, 'Your colour'] as const]
  const height = Math.round(value.subtitlePosition * 100 + value.subtitleOffsetY), sideways = value.subtitleOffsetX
  const move = (to: number) => onChange({ subtitlePosition: (to - value.subtitleOffsetY) / 100 })
  return <>
    <section aria-label="Size"><h3 className="source-heading">Size{size ? null : <span>{sizeLabel(style)}</span>}</h3>
      <div className="track-choice"><Segmented label="Subtitle size" value={size} options={subtitleSizes.map(([value, label]) => ({ value, label }))} onChange={amount => onChange({ subtitleSize: Number(amount) })} /></div></section>
    <section aria-label="Look"><h3 className="source-heading">Look{look ? null : <span>Your own</span>}</h3>
      <div className="track-choice"><Segmented label="Subtitle look" value={look} options={looks.map(value => ({ value, label: subtitleLooks[value].label }))} onChange={next => onChange(appearance({ ...style, ...subtitleLooks[next].values }))} /></div></section>
    <section aria-label="Colour"><h3 className="source-heading">Colour</h3>
      <Choices label="Subtitle colour" value={colour} onChange={value => onChange({ subtitleTextColor: value })} className="track-choice flex flex-wrap gap-2" itemClassName="settings-swatch"
        options={colours.map(([value, label]) => ({ value: value as string, label, content: <span style={{ background: value }} /> }))} /></section>
    <div className="source-options track-style-options">
      <Stepper label="Height" value={steps(height, 'lower', 'higher')} less={{ label: 'Lower', icon: <ArrowDown aria-hidden="true" />, onClick: height > furthest.down ? () => move(Math.max(furthest.down, height - step)) : undefined }}
        more={{ label: 'Higher', icon: <ArrowUp aria-hidden="true" />, onClick: height < furthest.up ? () => move(Math.min(furthest.up, height + step)) : undefined }} />
      <Stepper label="Sideways" value={steps(sideways, 'left', 'right')} less={{ label: 'Left', icon: <ArrowLeft aria-hidden="true" />, onClick: sideways > furthest.left ? () => onChange({ subtitleOffsetX: Math.max(furthest.left, sideways - step) }) : undefined }}
        more={{ label: 'Right', icon: <ArrowRight aria-hidden="true" />, onClick: sideways < furthest.right ? () => onChange({ subtitleOffsetX: Math.min(furthest.right, sideways + step) }) : undefined }} />
      <label>Font<SettingsSelect className="w-40" value={value.subtitleFontFamily} onValueChange={font => onChange({ subtitleFontFamily: font })}>
        {(fonts.some(([font]) => font === value.subtitleFontFamily) ? fonts : [...fonts, [value.subtitleFontFamily, value.subtitleFontFamily]]).map(([font, label]) => <option key={font} value={font}>{label}</option>)}
      </SettingsSelect></label>
    </div>
    <section aria-label="More" className="source-fixes track-more-rows">
      <Link to="/settings/subtitles/exact" aria-label="More detail, your defaults in Settings"><Settings2 aria-hidden="true" /><strong>More detail</strong><span>Your defaults, in Settings</span><ChevronRight aria-hidden="true" /></Link>
    </section>
    {onReset ? <Button type="button" variant="secondary" className="mt-4 h-11 w-full" onClick={onReset}>Use my default style</Button> : null}
  </>
}

/** "2 steps higher" */
function steps(pixels: number, less: string, more: string) {
  const count = Math.round(Math.abs(pixels) / step * 10) / 10
  return count ? `${count} ${count === 1 ? 'step' : 'steps'} ${pixels < 0 ? less : more}` : 'Normal'
}

type Side = { label: string; icon: ReactNode; onClick?: () => void }
function Stepper({ label, value, less, more }: { label: string; value: string; less: Side; more: Side }) {
  // Stays focusable at the end of its range, so the keyboard doesn't lose its place.
  const button = (side: Side) => <Button type="button" variant="secondary" size="icon" aria-label={side.label} aria-disabled={!side.onClick} className="aria-disabled:opacity-40" onClick={side.onClick}>{side.icon}</Button>
  return <div role="group" aria-label={label} className="track-stepper"><span>{label}</span><span role="status">{value}</span>{button(less)}{button(more)}</div>
}
