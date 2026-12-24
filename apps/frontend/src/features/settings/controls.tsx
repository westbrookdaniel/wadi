import { createContext, useContext, useId, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ChevronDown, ChevronRight, RotateCcw } from 'lucide-react'
import { Link, useRouter } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { TYPING_DELAY } from '@/lib/autosave'
import { leave } from '@/lib/back'
import { notALogin } from '@/lib/passwords'
import { cn } from '@/lib/utils'
import { settings, type SettingId } from './settings-index'
import { useReveal } from './settings-target'

type RowInfo = { id: string; label: string; describedBy?: string }
const RowContext = createContext<RowInfo>({ id: '', label: '' })

type Back = { to: '/settings' | '/settings/home' | '/settings/playback' | '/settings/subtitles'; label: string; phoneOnly?: boolean }
const toSettings: Back = { to: '/settings', label: 'Settings', phoneOnly: true }
export function PageHeader({ title, back = toSettings, help, action }: { title: string; back?: Back | null; help?: ReactNode; action?: ReactNode }) {
  const router = useRouter()
  return <header className="mb-7 grid gap-1.5">
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-3">
      {back ? <Link to={back.to} onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); leave(router, back.to) }} aria-label={`Back to ${back.label}`} className={cn('-ml-2 grid size-9 shrink-0 place-items-center rounded-full hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring', back.phoneOnly && 'min-[801px]:hidden')}><ArrowLeft className="size-5" aria-hidden="true" /></Link> : null}
      <h1 className="mr-auto min-w-0 text-[30px] leading-tight font-semibold tracking-[-0.03em]">{title}</h1>
      {action}
    </div>
    {help ? <p className="text-sm text-muted-foreground">{help}</p> : null}
  </header>
}

export function Section({ title, id, action, children, className }: { title?: string; id?: SettingId; action?: ReactNode; children: ReactNode; className?: string }) {
  const headingId = useId()
  const content = <>
    {title ? <div className="flex min-h-9 items-center justify-between gap-3"><h2 id={headingId} className="settings-heading font-semibold">{title}</h2>{action}</div> : null}
    {children}
  </>
  const shared = { 'aria-labelledby': title ? headingId : undefined, className: cn('mb-9 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1', className) }
  return id ? <Setting id={id} {...shared}>{content}</Setting> : <section {...shared}>{content}</section>
}

/** Marks everything inside as belonging to one entry of the search index. */
export function Setting({ id, children, className, ...props }: { id: SettingId; children: ReactNode; className?: string; 'aria-labelledby'?: string; 'aria-label'?: string }) {
  const ref = useRef<HTMLElement>(null)
  useReveal(ref, id)
  return <section ref={ref} data-setting={id} className={cn('settings-target', className)} {...props}>{children}</section>
}

export function SettingRow({ id, label = settings[id].label, help, error, changed, onReset, dense, disabled, stacked, children }: {
  id: SettingId; label?: string; help?: ReactNode; error?: ReactNode; changed?: boolean; onReset?: () => void; dense?: boolean; disabled?: boolean; /** More than one button: on a phone they go below the text. */ stacked?: boolean; children?: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useReveal(ref, id)
  const control = `setting-${id}`
  return <div ref={ref} data-setting={id} className={cn('settings-target settings-row', dense ? 'min-h-[52px] py-1.5' : 'min-h-[66px] py-[11px]')}>
    <div className={cn('min-w-0 flex-1 basis-32', stacked && 'max-[800px]:basis-full', disabled && 'opacity-55')}>
      <label htmlFor={control} className="font-medium [overflow-wrap:anywhere]">{label}</label>
      {changed ? <span className="ml-2 inline-block size-[7px] rounded-full bg-primary align-middle"><span className="sr-only">Changed</span></span> : null}
      {help ? <div id={`${control}-help`} className="text-[13px] leading-snug text-muted-foreground">{help}</div> : null}
      {error ? <p role="alert" className="mt-1 text-[13px] text-destructive">{error}</p> : null}
    </div>
    <div className="flex max-w-full min-w-0 items-center justify-end gap-2">
      {changed && onReset ? <button type="button" aria-label={`Reset ${label}`} title="Reset" onClick={onReset} className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"><RotateCcw className="size-4" aria-hidden="true" /></button> : null}
      <RowContext.Provider value={{ id: control, label, describedBy: help ? `${control}-help` : undefined }}>{children}</RowContext.Provider>
    </div>
  </div>
}

export function LinkRow({ id, help, value, to }: { id: SettingId; help?: string; value?: string; to: '/settings/home/top' | '/settings/playback/fine-tuning' | '/settings/subtitles/exact' }) {
  const ref = useRef<HTMLDivElement>(null)
  useReveal(ref, id)
  return <div ref={ref} data-setting={id} className="settings-target settings-row p-0!">
    <Link to={to} className="-mx-3 flex min-h-[66px] flex-1 items-center gap-4 rounded-xl px-3 py-[11px] hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring">
      <span className="min-w-0 flex-1"><span className="block font-medium">{settings[id].label}</span>{help ? <span className="block text-[13px] text-muted-foreground">{help}</span> : null}</span>
      {value ? <span className="text-muted-foreground">{value}</span> : null}
      <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
    </Link>
  </div>
}

export function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; label?: string }) {
  const row = useContext(RowContext)
  return <button type="button" role="switch" id={label ? undefined : row.id || undefined} aria-label={label ?? row.label} aria-describedby={row.describedBy} aria-checked={checked} disabled={disabled}
    onClick={() => onChange(!checked)} className="settings-switch"><span /></button>
}

const selectClass = 'relative flex w-auto max-w-full min-w-0 items-center'
/** A plain value that opens the system's own list. */
export function ValueSelect({ value, onChange, options, disabled, label, className }: { value: string; onChange: (value: string) => void; options: readonly (readonly [value: string, label: string])[]; disabled?: boolean; label?: string; className?: string }) {
  const row = useContext(RowContext)
  return <span className={cn(selectClass, className)}>
    <select id={label ? undefined : row.id || undefined} aria-label={label ?? row.label} aria-describedby={row.describedBy} value={value} disabled={disabled} onChange={event => onChange(event.target.value)} className="settings-select">
      {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select>
    <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2 size-4" />
  </span>
}

/** Common amounts in a list, and any other allowed amount through "Other…". */
export function AmountSelect({ value, onChange, common, min, max, unit, format }: { value: number; onChange: (value: number, delay?: number) => void; common: readonly number[]; min: number; max: number; unit: string; format: (value: number) => string }) {
  const [other, setOther] = useState(false)
  const row = useContext(RowContext)
  const amounts = common.includes(value) ? common : [...common, value].sort((a, b) => a - b)
  return <>
    {other ? <span className="flex items-center gap-2"><TextControl className="w-20 text-right" type="number" autoFocus label={`${row.label}, ${unit}`} min={min} max={max} value={String(value)}
      problem={text => text.trim() && Number.isInteger(Number(text)) && Number(text) >= min && Number(text) <= max ? null : `Enter a whole number from ${min} to ${max}.`}
      onChange={text => onChange(Number(text), TYPING_DELAY)} /><span className="text-muted-foreground">{unit}</span></span> : null}
    <ValueSelect value={other ? 'other' : String(value)} onChange={next => { setOther(next === 'other'); if (next !== 'other') onChange(Number(next)) }} options={[...amounts.map(amount => [String(amount), format(amount)] as const), ['other', 'Other…']]} />
  </>
}

/** Saves while typing. Text that cannot be used stays in the box with the reason, and is never saved. */
export function TextControl({ value, onChange, problem, label, className, ...props }: { value: string; onChange: (value: string) => void; problem?: (text: string) => string | null; label?: string; className?: string } & Pick<React.ComponentProps<'input'>, 'type' | 'min' | 'max' | 'step' | 'maxLength' | 'placeholder' | 'autoFocus' | 'disabled' | 'inputMode'>) {
  const row = useContext(RowContext), errorId = useId()
  const [text, setText] = useState<string | null>(null)
  const error = text === null ? null : problem?.(text) ?? null
  return <span className="grid justify-items-end gap-1">
    <Input {...notALogin} {...props} id={label ? undefined : row.id || undefined} aria-label={label ?? row.label} aria-describedby={[row.describedBy, error ? errorId : null].filter(Boolean).join(' ') || undefined} aria-invalid={error ? true : undefined} className={cn('rounded-[10px] md:text-sm', className)}
      value={text ?? value} onChange={event => { const next = event.target.value; setText(next); if (!problem?.(next)) onChange(next) }} onBlur={() => { if (!error) setText(null) }} />
    {error ? <span id={errorId} role="alert" className="max-w-64 text-right text-xs text-destructive">{error}</span> : null}
  </span>
}

export function Slider({ value, onChange, min = 0, max = 100, step = 1, format }: { value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number; format: (value: number) => string }) {
  const row = useContext(RowContext)
  return <span className="flex min-w-0 items-center gap-4 max-[800px]:gap-2">
    <input type="range" id={row.id} aria-label={row.label} aria-describedby={row.describedBy} aria-valuetext={format(value)} min={min} max={max} step={step} value={value} onChange={event => onChange(Number(event.target.value))}
      className="settings-slider w-[150px] min-w-0 max-[800px]:w-[110px]" style={{ '--fill': `${(value - min) / (max - min) * 100}%` } as React.CSSProperties} />
    <span className="w-14 text-right tabular-nums">{format(value)}</span>
  </span>
}

/** Radio group with arrow keys. Nothing is selected when `value` matches no option. */
export function Choices<T extends string>({ label, value, onChange, options, className, itemClassName }: { label: string; value: T | null; onChange: (value: T) => void; options: readonly { value: T; label: string; content?: ReactNode }[]; className?: string; itemClassName?: string }) {
  const current = Math.max(0, options.findIndex(option => option.value === value))
  return <div role="radiogroup" aria-label={label} className={className} onKeyDown={event => {
    const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')]
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    const from = event.target instanceof HTMLElement ? radios.indexOf(event.target) : current
    const order = options.map((_, index) => index)
    // Up and down go through one column after another, which in a single row is the same as left and right.
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { const columns = radios.filter(radio => radio.offsetTop === radios[0].offsetTop).length; order.sort((a, b) => a % columns - b % columns || a - b) }
    const next = order[(order.indexOf(from) + step + order.length) % order.length]
    radios[next]?.focus(); onChange(options[next].value)
  }}>
    {options.map((option, index) => <button key={option.value} type="button" role="radio" aria-label={option.label} aria-checked={option.value === value} tabIndex={index === current ? 0 : -1} className={itemClassName} onClick={() => onChange(option.value)}>{option.content ?? option.label}</button>)}
  </div>
}
export function Segmented<T extends string>(props: Omit<React.ComponentProps<typeof Choices<T>>, 'className' | 'itemClassName'>) {
  return <Choices {...props} className="settings-segmented" />
}

/** In a row, the row's label names the button. */
export function ActionButton({ className, ...props }: React.ComponentProps<typeof Button>) {
  const row = useContext(RowContext)
  return <Button variant="secondary" type="button" id={row.id || undefined} aria-describedby={row.describedBy} className={cn('h-9 rounded-[11px] px-4', className)} {...props} />
}

export function SettingsLoading({ rows = 6 }: { rows?: number }) {
  return <div role="status" aria-label="Loading settings" className="grid gap-px">
    {Array.from({ length: rows }, (_, index) => <div key={index} className="settings-row min-h-[66px]"><div className="grid flex-1 gap-2"><Skeleton className="h-4 w-40 max-w-full" /><Skeleton className="h-3 w-64 max-w-full" /></div><Skeleton className="h-[26px] w-11" /></div>)}
  </div>
}
export function LoadError({ children, onRetry }: { children: ReactNode; onRetry: () => void }) {
  return <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-muted/60 p-5"><p>{children}</p><ActionButton className="bg-background" onClick={onRetry}>Try again</ActionButton></div>
}
