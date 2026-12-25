import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, Copy, Ellipsis, Plus, X } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { createInvite, deleteInvite, invitesQuery, queryKeys } from '@/api/queries'
import type { Invite, NewInvite } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useAfterClose } from '@/hooks/use-after-close'
import { desktopBridge } from '@/lib/desktop'
import { notALogin } from '@/lib/passwords'
import { discardThen } from '@/lib/unsaved'
import { cn } from '@/lib/utils'
import { inviteDetails, inviteTitle, linkSummary, parseEntries } from './invite-text'

const MAX_ENTRIES = 500, MAX_JOINS = 10000
const wide = 'h-12 w-full rounded-xl text-[15px]'
const alertText = 'text-sm text-destructive [overflow-wrap:anywhere]'

/** Makes and manages the admin's invites. Mount it to open it. */
export function InviteDialog({ onClose }: { onClose: () => void }) {
  const client = useQueryClient(), invites = useQuery(invitesQuery())
  const [making, setMaking] = useState(false), [ready, setReady] = useState<Invite | null>(null), [entries, setEntries] = useState<string[]>([])
  const opener = useRef<Element | null>(null)
  const setItems = (change: (items: Invite[]) => Invite[]) => client.setQueryData<Invite[]>(queryKeys.invites, items => items && change(items))
  const items = invites.data

  const [title, content] = ready ? ['Your link is ready', <ReadyLink key="ready" invite={ready} onDone={onClose} />]
    : making || items?.length === 0 ? ['Invite someone', <NewInviteForm key="new" entries={entries} setEntries={setEntries} onCreated={invite => { setItems(items => [invite, ...items]); setReady(invite) }} />]
    : items ? ['Invites', <InviteList key="list" items={items} onNew={() => setMaking(true)} onRemoved={id => setItems(items => items.filter(item => item.id !== id))} />]
    : ['Invites', invites.isError ? <div key="error" role="alert" className="grid justify-items-start gap-3"><p>Couldn’t load your invites. {invites.error.message}</p><Button variant="secondary" onClick={() => void invites.refetch()}>Try again</Button></div>
      : <div key="loading" role="status" aria-label="Loading your invites" className="grid gap-4"><Skeleton className="h-12 rounded-xl" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div>]

  return <Dialog open onOpenChange={open => { if (!open) discardThen(onClose, entries.length > 0 && !ready) }}>
    <DialogContent aria-describedby={undefined} className="gap-6 rounded-[22px] p-5 text-[15px] sm:max-w-[500px] sm:p-7"
      onOpenAutoFocus={event => { opener.current = document.activeElement; event.preventDefault(); if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus() }}
      onCloseAutoFocus={event => { event.preventDefault(); if (opener.current instanceof HTMLElement) opener.current.focus() }}>
      <DialogTitle className="pr-8 text-[22px] font-semibold tracking-[-0.03em]">{title}</DialogTitle>
      {content}
    </DialogContent>
  </Dialog>
}

function NewInviteForm({ entries, setEntries, onCreated }: { entries: string[]; setEntries: (entries: string[]) => void; onCreated: (invite: Invite) => void }) {
  const [certain, setCertain] = useState(false)
  const [text, setText] = useState(''), [entryProblem, setEntryProblem] = useState('')
  // Until it is chosen, one person for an open link and no limit for named people.
  const [chosenLimit, setChosenLimit] = useState<string | null>(null), [amount, setAmount] = useState(''), [amountProblem, setAmountProblem] = useState('')
  const [days, setDays] = useState('7')
  const entryInput = useRef<HTMLInputElement>(null), amountInput = useRef<HTMLInputElement>(null)
  const create = useMutation({ mutationFn: createInvite, onSuccess: onCreated })
  const limit = chosenLimit ?? (certain ? 'none' : '1')

  /** Turns the text into entries. Anything that is not an email or @domain stays in the box. */
  const add = (value: string) => {
    const { found, rest } = parseEntries(value), next = [...new Set([...entries, ...found])]
    const problem = rest ? `“${rest}” isn’t an email or @domain.` : next.length > MAX_ENTRIES ? `Use up to ${MAX_ENTRIES} emails and domains for one invite.` : ''
    setEntries(next); setText(rest); setEntryProblem(problem)
    return problem ? null : next
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (create.isPending) return
    let allowed: NewInvite['allowed'] = null
    if (certain) {
      allowed = add(text)
      if (allowed && !allowed.length) setEntryProblem('Add an email or @domain first.')
      if (!allowed?.length) { entryInput.current?.focus(); return }
    }
    const people = Number(limit === 'other' ? amount.trim() : limit)
    if (limit !== 'none' && (!Number.isInteger(people) || people < 1 || people > MAX_JOINS)) {
      setAmountProblem(`Enter a whole number from 1 to ${MAX_JOINS}.`); amountInput.current?.focus(); return
    }
    create.mutate({ allowed, max_joins: limit === 'none' ? null : people, expires_in_days: days === 'never' ? null : Number(days) })
  }

  return <form noValidate className="grid min-w-0 gap-5" onSubmit={submit}>
    <fieldset className="flex rounded-[13px] bg-muted p-1">
      <legend className="sr-only">Who can join</legend>
      {[false, true].map(value => <label key={String(value)} className="relative grid min-h-[42px] flex-auto cursor-pointer place-items-center rounded-[10px] px-1 text-center leading-tight font-medium text-muted-foreground sm:flex-1 has-checked:bg-foreground has-checked:text-background has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring">
        <input type="radio" name="invite-who" className="sr-only" checked={certain === value} onChange={() => setCertain(value)} />{value ? 'Certain people' : 'Anyone with the link'}</label>)}
    </fieldset>

    {certain ? <div className="grid min-w-0 gap-2">
      <label htmlFor="invite-people" className="sr-only">Emails and domains</label>
      <div className={cn('flex min-w-0 flex-wrap content-start gap-1.5 rounded-xl border border-input p-2 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30', entryProblem && 'border-destructive')} onClick={event => { if (event.target === event.currentTarget) entryInput.current?.focus() }}>
        <ul className="contents" aria-label="Who can join">{entries.map(entry => <li key={entry} className="flex max-w-full min-w-0 items-center rounded-[10px] bg-muted pl-2.5 font-medium">
          <span className="min-w-0 truncate" title={entry}>{entry}</span>
          <button type="button" aria-label={`Remove ${entry}`} className="grid size-8 shrink-0 place-items-center rounded-[10px] text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring" onClick={() => { setEntries(entries.filter(item => item !== entry)); entryInput.current?.focus() }}><X className="size-3.5" aria-hidden="true" /></button>
        </li>)}</ul>
        <input {...notALogin} ref={entryInput} id="invite-people" type="text" inputMode="email" autoCapitalize="none" spellCheck={false} value={text} placeholder={entries.length ? 'Add another' : 'Add an email'}
          aria-invalid={entryProblem ? true : undefined} aria-describedby="invite-people-note" className="h-8 min-w-32 flex-1 bg-transparent px-1.5 text-base outline-none placeholder:text-muted-foreground sm:text-[15px]"
          onChange={event => { const { value } = event.target; if (/[\s,;]/.test(value)) add(value); else { setText(value); setEntryProblem('') } }}
          onPaste={event => {
            event.preventDefault()
            const { selectionStart, selectionEnd } = event.currentTarget
            add(text.slice(0, selectionStart ?? text.length) + event.clipboardData.getData('text') + text.slice(selectionEnd ?? text.length))
          }}
          onKeyDown={event => {
            if (event.key === 'Enter' && text.trim()) { event.preventDefault(); add(text) }
            if (event.key === 'Backspace' && !text) setEntries(entries.slice(0, -1))
          }} />
      </div>
      <p id="invite-people-note" role={entryProblem ? 'alert' : undefined} className={entryProblem ? alertText : 'text-sm text-muted-foreground'}>{entryProblem || 'An email, or @example.org for everyone there. You can paste a list.'}</p>
    </div> : null}

    <div className="grid">
      <SelectRow label="How many can join" value={limit} onChange={value => { setChosenLimit(value); setAmountProblem('') }}
        extra={limit === 'other' ? <Input ref={amountInput} autoFocus aria-label="Number of people" inputMode="numeric" maxLength={5} className="w-20 text-right" value={amount} aria-invalid={amountProblem ? true : undefined} aria-describedby={amountProblem ? 'invite-amount-problem' : undefined} onChange={event => { setAmount(event.target.value); setAmountProblem('') }} /> : null}>
        <option value="1">1 person</option>{[2, 5, 10, 25].map(people => <option key={people} value={people}>{people} people</option>)}<option value="other">Other…</option><option value="none">No limit</option>
      </SelectRow>
      {amountProblem ? <p id="invite-amount-problem" role="alert" className={cn(alertText, 'pb-3')}>{amountProblem}</p> : null}
      <div className="border-t border-border" />
      <SelectRow label="Link stops working" value={days} onChange={setDays}><option value="1">After 1 day</option><option value="7">After 7 days</option><option value="30">After 30 days</option><option value="never">Never</option></SelectRow>
    </div>

    {create.error ? <p role="alert" className={alertText}>{create.error.message}</p> : null}
    <Button type="submit" className={wide} disabled={create.isPending}>{create.isPending ? 'Creating…' : 'Create link'}</Button>
  </form>
}

function SelectRow({ label, value, onChange, extra, children }: { label: string; value: string; onChange: (value: string) => void; extra?: ReactNode; children: ReactNode }) {
  return <div className="flex min-h-[62px] items-center justify-between gap-2">
    <span className="min-w-0 font-medium" aria-hidden="true">{label}</span>
    <span className="flex shrink-0 items-center gap-2">{extra}<span className="relative -mr-2 flex items-center">
      <select aria-label={label} value={value} onChange={event => onChange(event.target.value)} className="field-sizing-content min-h-11 cursor-pointer appearance-none rounded-[10px] bg-transparent pr-8 pl-2.5 text-right text-base font-medium outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring sm:text-[15px] [&>option]:bg-popover [&>option]:text-popover-foreground">{children}</select>
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2 size-4" />
    </span></span>
  </div>
}

function useCopy(url: string) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const copy = async () => {
    try {
      const desktop = desktopBridge()
      if (!desktop) await navigator.clipboard.writeText(url)
      else if (desktop.copyStreamLink) await desktop.copyStreamLink(url)
      else throw new Error('Copying needs a newer desktop app.')
      setState('copied')
    } catch { setState('failed') }
  }
  return { state, copy }
}
const shortLink = (url: string) => url.replace(/^https?:\/\//, '')

function ReadyLink({ invite, onDone }: { invite: Invite; onDone: () => void }) {
  const { state, copy } = useCopy(invite.url)
  return <div className="grid min-w-0 gap-5">
    <div className="grid gap-3">
      <div className="flex items-center gap-3 rounded-[13px] bg-muted p-1.5 pl-4">
        <span className="min-w-0 flex-1 py-1 font-medium wrap-anywhere select-all">{shortLink(invite.url)}</span>
        <Button autoFocus type="button" className="rounded-[10px] text-[15px]" onClick={() => void copy()}>{state === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{state === 'copied' ? 'Copied' : 'Copy'}</Button>
      </div>
      <p className="px-0.5 text-sm text-muted-foreground">{linkSummary(invite)}</p>
      <CopyResult state={state} />
    </div>
    <Button type="button" variant="secondary" className={wide} onClick={onDone}>Done</Button>
  </div>
}

function CopyResult({ state, url }: { state: 'idle' | 'copied' | 'failed'; url?: string }) {
  return <p role="status" className={state === 'failed' ? alertText : 'sr-only'}>{state === 'copied' ? 'Link copied.' : state === 'failed' ? <>Couldn’t copy. Select the link and copy it{url ? <>: <span className="text-foreground select-all">{shortLink(url)}</span></> : '.'}</> : ''}</p>
}

function InviteList({ items, onNew, onRemoved }: { items: Invite[]; onNew: () => void; onRemoved: (id: string) => void }) {
  const [message, setMessage] = useState(''), [asking, setAsking] = useState<Invite | null>(null)
  const remove = useMutation({ mutationFn: (invite: Invite) => deleteInvite(invite.id), onSettled: () => setAsking(null), onSuccess: (_, invite) => { onRemoved(invite.id); setMessage(invite.status === 'active' ? 'Link turned off.' : 'Invite removed.') } })
  return <div className="grid min-w-0 gap-4">
    <Button type="button" className={wide} onClick={onNew}><Plus aria-hidden="true" />New invite</Button>
    <ul className="grid grid-cols-1">{items.map(invite => <InviteRow key={invite.id} invite={invite} busy={remove.isPending} onRemove={() => { setMessage(''); if (invite.status === 'active') setAsking(invite); else remove.mutate(invite) }} />)}</ul>
    {remove.error ? <p role="alert" className={alertText}>{remove.error.message}</p> : null}
    <p role="status" className="sr-only">{message}</p>
    <Dialog open={Boolean(asking)} onOpenChange={open => { if (!open && !remove.isPending) setAsking(null) }}><ReturnFocusDialogContent aria-describedby={undefined}>
      <DialogHeader><DialogTitle>Turn off this link?</DialogTitle></DialogHeader>
      <DialogFooter><Button variant="secondary" type="button" disabled={remove.isPending} onClick={() => setAsking(null)}>Cancel</Button><Button variant="destructive" type="button" disabled={remove.isPending} onClick={() => { if (asking) remove.mutate(asking) }}>Turn off</Button></DialogFooter>
    </ReturnFocusDialogContent></Dialog>
  </div>
}

const rowButton = 'size-11 rounded-full text-muted-foreground'
function InviteRow({ invite, busy, onRemove }: { invite: Invite; busy: boolean; onRemove: () => void }) {
  const { state, copy } = useCopy(invite.url), { afterClose, onCloseAutoFocus } = useAfterClose()
  const active = invite.status === 'active', title = inviteTitle(invite)
  return <li className="grid grid-cols-1 gap-1 border-t border-border py-2.5">
    <div className="flex items-center">
      <div className={cn('min-w-0 flex-1 pr-2', !active && 'text-muted-foreground')}>
        <p className="truncate font-medium" title={invite.allowed?.join(', ')}>{title}</p>
        <p className="text-sm text-muted-foreground">{inviteDetails(invite)}</p>
      </div>
      {active ? <Button type="button" variant="ghost" size="icon-lg" className={rowButton} aria-label={`Copy link: ${title}`} onClick={() => void copy()}>{state === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}</Button> : null}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild><Button type="button" variant="ghost" size="icon-lg" className={cn(rowButton, '-mr-2')} disabled={busy} aria-label={`Options: ${title}`}><Ellipsis aria-hidden="true" /></Button></DropdownMenu.Trigger>
        <DropdownMenu.Portal><DropdownMenu.Content onCloseAutoFocus={onCloseAutoFocus} align="end" sideOffset={4} collisionPadding={12} className="z-50 min-w-40 rounded-xl border border-border bg-popover p-1.5 text-[15px] text-popover-foreground shadow-xl outline-none">
          <DropdownMenu.Item className={cn('flex min-h-11 cursor-default items-center rounded-lg px-3 font-medium outline-none select-none data-[highlighted]:bg-muted', active && 'text-destructive')} onSelect={() => afterClose(onRemove)}>{active ? 'Turn off' : 'Remove'}</DropdownMenu.Item>
        </DropdownMenu.Content></DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
    <CopyResult state={state} url={invite.url} />
  </li>
}
