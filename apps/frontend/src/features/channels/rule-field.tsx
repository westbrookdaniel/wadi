import { X } from 'lucide-react'
import { useId, useRef, useState } from 'react'

import { cn } from '@/lib/utils'

import { ruleKey, ruleName } from '../../../shared/mix.js'
import type { Rule, Words } from './channels'
import { matchRules } from './mix-rules'

const KINDS: Record<Rule['kind'], string> = { genre: 'Genre', anime: 'Genre', country: 'Country', person: 'Person', years: 'Years', like: 'Similar titles' }

/** Type a word, get a chip. Nothing becomes a rule unless Wadi knows what it means. */
export function RuleField({ label, hint, placeholder, rules, words, titles = true, onChange }: { label: string; hint?: string; placeholder: string; rules: Rule[]; words?: Words; /** Whether a title can be a rule. */ titles?: boolean; onChange: (rules: Rule[]) => void }) {
  const id = useId(), input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const taken = new Set(rules.map(ruleKey))
  const found = words ? matchRules(text, words, { titles }).filter(rule => !taken.has(ruleKey(rule))) : []
  const already = words && !found.length && matchRules(text, words, { titles }).length > 0
  const full = rules.length >= 12, typed = text.trim(), listed = open && found.length > 0, at = Math.min(active, found.length - 1)
  const type = (value: string) => { setText(value); setActive(0); setOpen(true) }
  const add = (rule?: Rule) => { if (!rule || full) return; onChange([...rules, rule]); setText(''); setActive(0); input.current?.focus() }
  const remove = (rule: Rule) => { onChange(rules.filter(item => item !== rule)); input.current?.focus() }
  return <div>
    <label htmlFor={id} className="mb-2.5 block text-sm font-medium">{label}</label>
    <div className="relative">
      <div onPointerDown={event => { if (event.target === event.currentTarget) { event.preventDefault(); input.current?.focus() } }} className="flex min-h-[52px] flex-wrap items-center gap-2 rounded-xl border border-transparent bg-foreground/5 p-1 has-[input:focus-visible]:border-ring has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring/30">
        {rules.map(rule => <span key={ruleKey(rule)} className="flex h-11 max-w-full items-center rounded-lg bg-foreground/10 pl-3 text-[15px]"><span className="truncate">{ruleName(rule)}</span>
          <button type="button" aria-label={`Remove ${ruleName(rule)}`} onClick={() => remove(rule)} className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"><X className="size-3.5" aria-hidden="true" /></button></span>)}
        <input ref={input} id={id} role="combobox" aria-expanded={listed} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={listed ? `${id}-${at}` : undefined} aria-describedby={`${id}-note`} autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="done" maxLength={80} disabled={full}
          value={text} placeholder={full ? 'That is the most rules' : rules.length ? 'Add' : placeholder} onChange={event => type(event.target.value)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter' || event.key === ',' && typed) { event.preventDefault(); add(found[at]) }
            else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { if (!found.length) return; event.preventDefault(); setOpen(true); setActive((at + (event.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length) }
            else if (event.key === 'Escape' && listed) { event.preventDefault(); event.stopPropagation(); setOpen(false) }
            else if (event.key === 'Backspace' && !text && rules.length) onChange(rules.slice(0, -1))
          }}
          className="h-11 min-w-[72px] flex-1 bg-transparent px-2.5 text-base outline-none placeholder:text-muted-foreground" />
      </div>
      <ul id={`${id}-list`} role="listbox" aria-label={`${label}: matches`} hidden={!listed} className="absolute inset-x-0 top-full z-30 mt-1.5 max-h-[min(340px,45svh)] overflow-y-auto rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg">
        {found.map((rule, index) => <li key={ruleKey(rule)} id={`${id}-${index}`} role="option" aria-selected={index === at} onPointerDown={event => event.preventDefault()} onPointerMove={() => setActive(index)} onClick={() => add(rule)} className={cn('flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-[15px]', index === at && 'bg-foreground/10')}><span className="min-w-0 flex-1 truncate">{ruleName(rule)}</span><span className="shrink-0 text-xs text-muted-foreground">{KINDS[rule.kind]}</span></li>)}
      </ul>
    </div>
    <p id={`${id}-note`} role="status" className="mt-2 text-[13px] leading-5 text-muted-foreground empty:hidden">{typed && words && !found.length ? already ? 'That is already here.' : `Nothing called “${typed}” in your addons.` : hint}</p>
  </div>
}
