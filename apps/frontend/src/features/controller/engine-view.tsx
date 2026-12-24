import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowBigUp, Delete } from 'lucide-react'
import { pageZoom } from '@/lib/look'
import { cn } from '@/lib/utils'
import type { Key } from './buttons'
import { createEngine, type Engine as ControllerEngine, type Panel, type Shown } from './engine'
import type { Family } from './pads'
import { takesNumbers } from './typing'

const NAMES: Record<Family, Partial<Record<Key, string>>> = {
  xbox: { a: 'A', b: 'B', x: 'X', y: 'Y', lb: 'LB', rb: 'RB', start: '☰' },
  playstation: { lb: 'L1', rb: 'R1', start: '☰' },
  // Every button is told apart by its place, and on these the letters are the other way round.
  nintendo: { a: 'B', b: 'A', x: 'Y', y: 'X', lb: 'L', rb: 'R', start: '+' },
}
const SHAPES: Partial<Record<Key, string>> = { a: 'M5 5l14 14M19 5 5 19', b: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z', x: 'M5 5h14v14H5z', y: 'M12 4 21 19H3z' }
const ARROWS: Partial<Record<Key, string>> = { up: 'M6 14l6-6 6 6', down: 'M6 10l6 6 6-6', left: 'M14 6l-6 6 6 6', right: 'M10 6l6 6-6 6' }

function Name({ name, family }: { name: Key; family: Family }) {
  const drawn = ARROWS[name] ?? (family === 'playstation' ? SHAPES[name] : undefined)
  return <kbd data-key={name}>{drawn ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d={drawn} /></svg> : NAMES[family][name]}</kbd>
}

/** The ring, what the buttons do, and a keyboard. Drawn again only when one of those changes. */
export function Engine({ awake }: { awake: boolean }) {
  const [shown, setShown] = useState<Shown>()
  const [engine, setEngine] = useState<ControllerEngine>()
  const ring = useRef<HTMLDivElement>(null), hints = useRef<HTMLDivElement>(null), panel = useRef<HTMLDivElement>(null), first = useRef(awake)
  useEffect(() => {
    const engine = createEngine(setShown, () => ring.current, () => hints.current, () => panel.current)
    setEngine(engine)
    return engine.start(first.current)
  }, [])
  return <div data-controller-ui="" aria-hidden="true" className={cn(shown?.dark && 'dark')} data-awake={shown?.awake || undefined} data-over={shown?.over || undefined} data-aside={shown?.aside || undefined}>
    {shown?.awake ? <div className="pad-bar" data-empty={!shown.hints.length || undefined}><div ref={hints}>{shown.hints.map(({ keys, label }) => <span key={keys.join()}>{keys.map(key => <Name key={key} name={key} family={shown.family} />)}{label}</span>)}</div></div> : null}
    {shown?.panel && engine ? <div ref={panel} className="pad-panel" data-kind={shown.panel.kind} style={shown.panel.kind === 'choices' ? placeBy(shown.panel.field) : undefined}>{shown.panel.kind === 'keyboard' ? <Keyboard panel={shown.panel} engine={engine} /> : <Choices panel={shown.panel} engine={engine} />}</div> : null}
    {shown?.awake ? <div ref={ring} className="pad-ring" hidden /> : null}
  </div>
}

/** Under its field, or above it where there is more room. */
function placeBy(field: HTMLElement): CSSProperties {
  const zoom = pageZoom(), { left, top, bottom, width } = field.getBoundingClientRect(), height = innerHeight / zoom, below = height - bottom / zoom - 80, above = top / zoom - 16
  return { left: Math.max(12, Math.min(left, innerWidth - Math.max(width, 260 * zoom)) / zoom), width: Math.max(width / zoom, 180), ...below > 200 || below > above ? { top: bottom / zoom + 10, maxHeight: below } : { bottom: height - top / zoom + 10, maxHeight: above } }
}

function Choices({ panel: { field }, engine }: { panel: Extract<Panel, { kind: 'choices' }>; engine: ControllerEngine }) {
  return [...field.options].filter(option => !option.disabled && !option.hidden).map(option => <button key={option.index} type="button" tabIndex={-1} data-first={option.selected || undefined} onClick={() => engine.choose(option.value)}>{option.label}</button>)
}

const LETTERS = ['1234567890', 'qwertyuiop', "asdfghjkl'", 'zxcvbnm,.-'], SYMBOLS = ['1234567890', '@#$%&*()_+', '/\\:;"!?=~^', '[]{}<>|`€£'], DIGITS = ['123', '456', '789']

function Keyboard({ panel: { field, value, caret }, engine }: { panel: Extract<Panel, { kind: 'keyboard' }>; engine: ControllerEngine }) {
  const numbers = takesNumbers(field), [symbols, setSymbols] = useState(false), [capitals, setCapitals] = useState(false)
  const words = field.type === 'password' ? '•'.repeat(value.length) : value
  const key = (text: string) => { const typed = capitals ? text.toUpperCase() : text; return <button key={text} type="button" tabIndex={-1} data-first={text === (numbers ? '5' : 'g') || undefined} onClick={() => { engine.press(typed); setCapitals(false) }}>{typed}</button> }
  const erase = <button type="button" tabIndex={-1} onClick={engine.erase}><Delete /></button>, done = <button type="button" tabIndex={-1} data-done="" onClick={() => engine.done(field)}>Done</button>
  return <div data-numbers={numbers || undefined}>
    <p>{value ? <>{words.slice(0, caret)}<i />{words.slice(caret)}</> : <><i /><span>{field.placeholder || field.getAttribute('aria-label') || field.labels?.[0]?.textContent}</span></>}</p>
    {(numbers ? DIGITS : symbols ? SYMBOLS : LETTERS).map((row, index) => <div key={index}>{[...row].map(key)}</div>)}
    {numbers ? <div>{erase}{key('0')}{done}</div> : <div>
      <button type="button" tabIndex={-1} aria-pressed={capitals} disabled={symbols} onClick={() => setCapitals(!capitals)}><ArrowBigUp /></button>
      <button type="button" tabIndex={-1} onClick={() => { setSymbols(!symbols); setCapitals(false) }}>{symbols ? 'abc' : '#+='}</button>
      {/@/.test(field.type) || field.type === 'email' ? key('@') : null}
      <button type="button" tabIndex={-1} data-space="" onClick={() => engine.press(' ')} />
      {erase}{done}
    </div>}
  </div>
}
