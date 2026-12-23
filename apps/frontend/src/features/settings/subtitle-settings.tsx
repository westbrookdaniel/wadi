import type { ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys, subtitleStyleQuery, updateSubtitleStyle } from '@/api/queries'
import type { SubtitleStyle } from '@/api/types'
import { captionBackgroundStyle, captionStyle } from '@/features/media/detail/player/caption-style'
import { TYPING_DELAY, useAutosave } from '@/lib/autosave'
import { useAppStore } from '@/store/app-store'
import { useDeviceStore } from '@/store/device-store'
import { Choices, LinkRow, LoadError, PageHeader, Section, Segmented, SettingRow, SettingsLoading, Slider, TextControl, ValueSelect } from './controls'
import type { SettingId } from './settings-index'
import { appearance, currentLook, isColour, looks, sizeLabel, subtitleColours, subtitleLooks, subtitleSizes } from './subtitle-styles'

type Form = { style: SubtitleStyle; update: (control: string, patch: Partial<SubtitleStyle>, delay?: number) => void }

function SubtitlePage({ header, children }: { header: ReactNode; children: (form: Form) => ReactNode }) {
  const profileId = useAppStore(state => state.activeProfileId), query = useQuery(subtitleStyleQuery(profileId))
  if (query.isError && !query.data) return <>{header}<LoadError onRetry={() => void query.refetch()}>Couldn’t load your subtitle style.</LoadError></>
  if (!query.data || !profileId) return <>{header}<SettingsLoading rows={4} /></>
  return <>{header}<SubtitleForm saved={query.data.style} device={query.data.device} profileId={profileId}>{children}</SubtitleForm></>
}
function SubtitleForm({ saved, device, profileId, children }: { saved: SubtitleStyle | null; device: SubtitleStyle; profileId: string; children: (form: Form) => ReactNode }) {
  const client = useQueryClient(), { queryKey } = subtitleStyleQuery(profileId), { playerDefaults } = queryKeys
  // null: this profile still uses the style this device had before.
  const { value, change } = useAutosave<SubtitleStyle | null>(JSON.stringify(queryKey), saved, async next => {
    await client.cancelQueries({ queryKey })
    const style = await updateSubtitleStyle(profileId, next)
    await client.cancelQueries({ queryKey })
    client.setQueryData(queryKey, { style, device })
    client.removeQueries({ queryKey: playerDefaults })
    return style
  })
  const style = value ?? device
  return <><SubtitleStage style={style} />{children({ style, update: (control, patch, delay) => change(control, current => ({ ...(current ?? device), ...patch }), delay) })}</>
}

export function SubtitleSettings() {
  const header = <PageHeader title="Subtitles" />
  return <SubtitlePage header={header}>{({ style, update }) => {
    const size = subtitleSizes.find(([value]) => Number(value) === style.subtitle_size)?.[0] ?? null
    const colour = style.subtitle_text_color.toLowerCase()
    const colours = subtitleColours.some(([value]) => value === colour) ? subtitleColours : [...subtitleColours, [colour, 'Your colour'] as const]
    return <>
      <Section id="subtitle-size" title="Size" action={size ? null : <span className="text-[13px] text-muted-foreground">{sizeLabel(style)}, {style.subtitle_size}×</span>}>
        <Segmented label="Subtitle size" value={size} options={subtitleSizes.map(([value, label]) => ({ value, label }))} onChange={value => update('size', { subtitle_size: Number(value) })} />
      </Section>
      <Section id="subtitle-style" title="Style" action={currentLook(style) ? null : <span className="text-[13px] text-muted-foreground">Custom</span>} className="mb-4">
        <Choices label="Subtitle style" value={currentLook(style)} onChange={look => update('look', subtitleLooks[look].values)} className="grid grid-cols-3 gap-2.5 pt-1" itemClassName="settings-card font-medium"
          options={looks.map(look => ({ value: look, label: subtitleLooks[look].label, content: <>
            <span className="h-[74px] place-items-center bg-[#8a5f52]"><span className="rounded text-center text-[clamp(12px,3vw,18px)]" style={{ ...captionStyle({ ...appearance({ ...style, ...subtitleLooks[look].values }), subtitleTextColor: '#ffffff' }), fontSize: undefined }}><span style={captionBackgroundStyle(appearance({ ...style, ...subtitleLooks[look].values }))}>Hello there</span></span></span>
            <span>{subtitleLooks[look].label}</span></> }))} />
      </Section>
      <Section>
        <SettingRow id="subtitle-colour">
          <Choices label="Subtitle colour" value={colour} onChange={value => update('colour', { subtitle_text_color: value })} className="flex flex-wrap gap-2" itemClassName="settings-swatch"
            options={colours.map(([value, label]) => ({ value: value as string, label, content: <span style={{ background: value }} /> }))} />
        </SettingRow>
        <LinkRow id="exact-values" to="/settings/subtitles/exact" help="Font, outline weight, background and custom colours" />
      </Section>
      <p className="-mt-4 text-[13px] text-muted-foreground">A film or show you styled in the player keeps its own look. “Use my defaults” there brings it back to this one.</p>
    </>
  }}</SubtitlePage>
}

export function SubtitleExactValues() {
  return <SubtitlePage header={<PageHeader title="Exact values" back={{ to: '/settings/subtitles', label: 'Subtitles' }} />}>{({ style, update }) => {
    const slider = (id: SettingId, key: 'subtitle_size' | 'subtitle_outline_width' | 'subtitle_background_opacity', min: number, max: number, step: number, format: (value: number) => string) =>
      <SettingRow id={id} dense><Slider min={min} max={max} step={step} value={style[key]} format={format} onChange={value => update(key, { [key]: value }, TYPING_DELAY)} /></SettingRow>
    const colour = (id: SettingId, key: 'subtitle_text_color' | 'subtitle_outline_color' | 'subtitle_background_color') =>
      <SettingRow id={id} dense><ColourControl value={style[key]} onChange={value => update(key, { [key]: value }, TYPING_DELAY)} /></SettingRow>
    const fonts = [['sans-serif', 'Sans'], ['serif', 'Serif'], ['monospace', 'Monospace'], ['system-ui', 'System']] as const
    return <Section>
      {slider('subtitle-scale', 'subtitle_size', 0.5, 3, 0.05, value => `${value}×`)}
      <SettingRow id="subtitle-font" dense><ValueSelect value={style.subtitle_font_family} onChange={value => update('font', { subtitle_font_family: value })} options={fonts.some(([value]) => value === style.subtitle_font_family) ? fonts : [...fonts, [style.subtitle_font_family, style.subtitle_font_family]]} /></SettingRow>
      {colour('subtitle-text-colour', 'subtitle_text_color')}
      <SettingRow id="subtitle-border" dense><ValueSelect value={style.subtitle_outline_style} onChange={value => update('border', { subtitle_outline_style: value })} options={[['outline', 'Outline'], ['shadow', 'Shadow']]} /></SettingRow>
      {slider('subtitle-outline-weight', 'subtitle_outline_width', 0, 6, 0.5, value => `${value} px`)}
      {colour('subtitle-outline-colour', 'subtitle_outline_color')}
      {colour('subtitle-background-colour', 'subtitle_background_color')}
      {slider('subtitle-background-opacity', 'subtitle_background_opacity', 0, 1, 0.05, value => `${Math.round(value * 100)}%`)}
    </Section>
  }}</SubtitlePage>
}

function ColourControl({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const tvMode = useDeviceStore(state => state.tvMode)
  const full = /^#[\da-f]{3}$/i.test(value) ? `#${[...value.slice(1)].map(digit => digit + digit).join('')}` : value
  return <>
    {tvMode ? <span className="size-7 rounded-full border border-border" style={{ background: value }} /> : <input type="color" aria-label="Pick a colour" value={isColour(full) ? full.toLowerCase() : '#000000'} onChange={event => onChange(event.target.value)} className="settings-colour" />}
    <TextControl className="w-28 text-right font-mono" value={value} onChange={onChange} maxLength={7} problem={text => isColour(text) ? null : 'Use a colour like #ffcc00.'} />
  </>
}

/** The player's own caption styles, with type sized to this picture as the player sizes it to the window. */
function SubtitleStage({ style }: { style: SubtitleStyle }) {
  const value = appearance(style)
  return <div role="img" aria-label="Subtitle preview" className="settings-stage mb-7">
    <svg viewBox="0 0 620 270" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="dusk" x2="0" y2="1"><stop stopColor="#432d44" /><stop offset="1" stopColor="#a54e4b" /></linearGradient><linearGradient id="sand" x2="0" y2="1"><stop stopColor="#7b3d33" /><stop offset="1" stopColor="#3b2027" /></linearGradient></defs>
      <path fill="url(#dusk)" d="M0 0h620v168H0z" /><circle cx="380" cy="150" r="37" fill="#ffdf9f" /><path fill="#5e2d39" d="M0 162l35-8 12-46h81l14 42 58 16h420v4H0z" /><path fill="url(#sand)" d="M0 170h620v100H0z" /><path fill="#21161b" d="M379 170h9l102 100H235z" /><path fill="#f5c179" d="M382 178h2l1 14h-4zM381 205h6l2 24h-10zM377 243h12l4 27h-17z" /></svg>
    <p style={{ ...captionStyle(value), fontSize: `calc(3.4cqw * ${value.subtitleSize})` }}><span style={captionBackgroundStyle(value)}>{'Whatever’s under that tarp,\nit isn’t furniture.'}</span></p>
  </div>
}
