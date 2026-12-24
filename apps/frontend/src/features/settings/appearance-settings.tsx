import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { desktopBridge } from '@/lib/desktop'
import { fitSize, sizes, sizesFor, type Size, type Theme, type ThemeName } from '@/lib/look'
import { cn } from '@/lib/utils'
import { useDeviceStore, type Spoilers } from '@/store/device-store'
import { changeWithUndo } from './change-with-undo'
import { Choices, PageHeader, Section, Setting, SettingRow } from './controls'
import { themeNames } from './settings-index'

export function AppearanceSettings() {
  const { theme, setTheme, size, setSize, spoilers, setSpoilers } = useDeviceStore()
  const offered = useSizes()
  return <>
    <PageHeader title="Appearance" />
    <div className="settings-wide @container max-w-[864px]">
      <Section id="appearance" className="mb-6">
        <Choices label="Theme" value={theme} onChange={next => changeWithUndo(theme, next, setTheme)} className="grid grid-cols-2 gap-x-[18px] gap-y-5 @min-[560px]:grid-cols-4" itemClassName="settings-card font-medium"
          options={(Object.entries(themeNames) as [Theme, string][]).map(([value, label]) => ({ value, label, content: <><ThemePicture theme={value} /><span>{label}</span></> }))} />
      </Section>
      {offered.length > 1 ? <SettingRow id="size"><SizeSlider value={fitSize(size, offered) as Size} offered={offered} onChange={next => changeWithUndo(size, next, setSize)} /></SettingRow> : null}
      <Setting id="spoilers" className="settings-row py-5">
        <span className="min-w-0 flex-1 basis-32 font-medium">Hide spoilers</span>
        <Choices label="Hide spoilers" value={spoilers} onChange={next => changeWithUndo(spoilers, next, setSpoilers)} className="grid w-[510px] max-w-full grid-cols-3 gap-[18px] max-[600px]:gap-3" itemClassName="settings-card content-start font-medium leading-tight"
          options={([['off', 'Off'], ['pictures', 'Pictures'], ['titles', 'Pictures and titles']] as const satisfies [Spoilers, string][]).map(([value, label]) => ({ value, label, content: <><SpoilerPicture hide={value} /><span>{label}</span></> }))} />
      </Setting>
    </div>
  </>
}

/** Home in a few shapes, in the theme's own colours. */
function ThemePicture({ theme }: { theme: Theme }) {
  if (theme === 'system') return <span className="grid *:[grid-area:1/1]"><HomeShapes theme="light" /><HomeShapes theme="dark" className="[clip-path:inset(0_0_0_50%)]" /></span>
  return <span><HomeShapes theme={theme} /></span>
}
function HomeShapes({ theme, className }: { theme: ThemeName; className?: string }) {
  return <svg data-theme={theme} viewBox="0 0 212 126" aria-hidden="true" className={cn('theme-picture', theme !== 'light' && theme !== 'sand' && 'dark', className)}>
    <path fill="var(--sidebar)" d="M0 0h22v126H0z" /><path fill="var(--border)" d="M21 0h1v126h-1z" /><circle cx="11" cy="18" r="4" fill="var(--primary)" />
    <g fill="var(--muted)"><rect x="34" y="14" width="104" height="50" rx="5" />{[34, 72, 110, 148, 186].map(x => <rect key={x} x={x} y="76" width="30" height="60" rx="5" />)}</g>
    <rect x="42" y="49" width="30" height="8" rx="4" fill="var(--primary)" /><rect x="146.5" y="14.5" width="51" height="49" rx="4.5" fill="var(--card)" stroke="var(--border)" />
  </svg>
}

/** A picture nobody has to be told about, as it is and as it is hidden. */
function SpoilerPicture({ hide }: { hide: Spoilers }) {
  return <span className="relative">
    <svg viewBox="0 0 160 90" aria-hidden="true" className={cn('w-full', hide !== 'off' && 'scale-125 blur-[9px]')}>
      <path fill="#17393d" d="M0 0h160v90H0z" /><circle cx="105" cy="18" r="7" fill="#e8eccf" />
      <path fill="#1f5253" d="M0 34h160v40H0z" /><path fill="#0f2f30" d="M0 74 6 50l6 22 5-30 7 28 6-24 6 26 6-32 7 30 6-24 6 26 7-34 7 32 6-22 6 24 7-30 7 28 6-22 6 24 7-32 7 30 6-24 6 22 7-26 5 20 5-24 7 26V92H0z" />
      <path fill="#0a1f20" d="M0 74h160v16H0z" /><path fill="#2b1a17" d="M66 58h28v18H66z" /><path fill="#1a100f" d="m62 60 18-13 18 13z" /><path fill="#ffb44c" d="M70 63h6v6h-6zM83 62h6v14h-6z" />
    </svg>
    {hide === 'titles' ? <span className="absolute bottom-[11%] left-[8%] h-[10%] w-[57%] rounded-full bg-white/70 blur-[2.5px]" /> : null}
  </span>
}

const onResize = (changed: () => void) => { window.addEventListener('resize', changed); return () => window.removeEventListener('resize', changed) }
/** The desktop window is always large enough for every size. */
function useSizes() {
  const fits = useSyncExternalStore(onResize, () => desktopBridge() ? sizes.join() : sizesFor(sizes).join())
  return fits.split(',').map(Number)
}

/** Changing the size moves everything on the page, so this puts the slider back under the pointer. */
function stayInPlace(element: HTMLElement) {
  // The desktop window's own zoom changes how large a pixel is, and the page's does not.
  const place = () => element.getBoundingClientRect().top * window.devicePixelRatio, before = place()
  const settle = () => requestAnimationFrame(() => window.scrollBy(0, (place() - before) / window.devicePixelRatio))
  window.addEventListener('resize', settle, { once: true })
  setTimeout(() => window.removeEventListener('resize', settle), 1000)
}

/** Snaps from size to size. It is used on letting go, because the slider itself changes size as well. */
function SizeSlider({ value, offered, onChange }: { value: Size; offered: number[]; onChange: (size: Size) => void }) {
  const [held, setHeld] = useState<number | null>(null), input = useRef<HTMLInputElement>(null), change = useRef(onChange)
  useEffect(() => { change.current = onChange })
  useEffect(() => {
    // React calls every step of a drag a change. The browser's own event comes once it is over, and after each key.
    const element = input.current!, done = () => { setHeld(null); stayInPlace(element); change.current(offered[Number(element.value)] as Size) }
    element.addEventListener('change', done)
    return () => element.removeEventListener('change', done)
  }, [offered])
  const index = held ?? offered.indexOf(value), last = offered.length - 1
  const at = (step: number) => ({ '--at': step / last }) as CSSProperties
  return <span className="settings-size">
    <span aria-hidden="true">{offered.map((size, step) => <span key={size} data-on={step === index || undefined} style={at(step)}>{size}%</span>)}</span>
    <span style={at(index)}>
      {offered.map((size, step) => <i key={size} data-past={step < index || undefined} style={at(step)} />)}
      <input ref={input} id="setting-size" type="range" min={0} max={last} step={1} value={index} aria-valuetext={`${offered[index]}%`} onChange={event => setHeld(Number(event.target.value))} />
    </span>
  </span>
}
