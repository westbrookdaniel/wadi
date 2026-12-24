import { useState, type ReactNode } from 'react'
import { Check, FileUp, LoaderCircle } from 'lucide-react'
import { AddonAvatar } from '@/components/addon-avatar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogTitle, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { useIsPhone } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'
import { failure } from '../addon-failure'
import { ActionButton } from '../controls'
import { MAX_FILE_BYTES } from './read-file'
import type { Progress } from './send-import'
import { counted, useFileDrop, useSending, wideButton, type Icon, type Parts, type Plan } from './use-transfer'

// What bringing things in from a file looks like, wherever the file is from.

export function TransferDialog({ open, onClose, tile, title, opener, children }: { open: boolean; onClose: () => void; tile: ReactNode; title: string; /** Finds the button that opened it. */ opener: string; children: (props: { phone: boolean; onBusy: (busy: boolean) => void }) => ReactNode }) {
  const phone = useIsPhone(), [busy, setBusy] = useState(false)
  // A stray click must not stop it. The close button does.
  return <Dialog open={open} onOpenChange={next => { if (!next) onClose() }}>
    <ReturnFocusDialogContent sheet={phone} showCloseButton aria-describedby={undefined} onOpenAutoFocus={event => { event.preventDefault(); (event.currentTarget as HTMLElement).focus() }}
      // The box it was opened from goes when the first addons arrive. The same button is then at the top.
      onCloseAutoFocus={event => { event.preventDefault(); document.querySelector<HTMLElement>(opener)?.focus() }}
      onInteractOutside={event => { if (busy) event.preventDefault() }} className={cn('grid-cols-[minmax(0,1fr)] gap-4 text-base *:data-[slot=dialog-close]:top-6 *:data-[slot=dialog-close]:right-5', phone ? '*:data-[slot=dialog-close]:top-10' : 'rounded-[22px] sm:max-w-[520px]')}>
      <DialogTitle className="flex items-center gap-3 pr-8 text-[22px] font-semibold tracking-[-0.025em]">{tile}{title}</DialogTitle>
      {children({ phone, onBusy: setBusy })}
    </ReturnFocusDialogContent>
  </Dialog>
}

/** `read` answers with what is wrong with the file, or nothing when it went on with it. */
export function FilePicker({ phone, name, kind, read }: { phone: boolean; name: string; /** "a Stremio export" */ kind: string; read: (text: string) => Promise<string | undefined> }) {
  const [reading, setReading] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const take = async (file: File | undefined) => {
    if (!file || reading) return
    setProblem(null)
    if (file.size > MAX_FILE_BYTES) return setProblem(`That file is too big to be ${kind}.`)
    setReading(true)
    try {
      const wrong = await read(await file.text())
      if (!wrong) return
      setProblem(wrong)
    } catch { setProblem('Couldn’t read that file. Please try again.') }
    setReading(false)
  }
  const over = useFileDrop(file => void take(file))
  const input = <input type="file" accept=".json,application/json" className="sr-only" disabled={reading} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void take(file) }} />
  const error = problem ? <p role="alert" className="text-sm font-normal text-destructive">{problem}</p> : null
  return phone ? <><label className={cn(wideButton, 'grid cursor-pointer place-items-center bg-primary text-primary-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring', reading && 'opacity-60')}>{input}{reading ? <LoaderCircle className="animate-spin" aria-label="Reading" /> : 'Choose the file'}</label>{error}</>
      : <label data-over={over || undefined} className="grid min-h-[148px] cursor-pointer place-items-center content-center gap-2.5 rounded-2xl border-2 border-dashed border-foreground/20 p-4 text-center font-medium transition-colors has-focus-visible:border-ring hover:border-foreground/35 data-over:border-primary data-over:bg-primary/10">
        {input}{reading ? <LoaderCircle className="size-[26px] animate-spin text-primary-text" aria-label="Reading" /> : <FileUp className="size-[26px] text-primary-text" aria-hidden="true" />}
        <span>Drop {name} or <span className="text-primary-text">choose it</span></span>{error}
      </label>
}

export function Row({ icon: Icon, label, count, children, below }: { icon: Icon; label: string; count: string; children?: ReactNode; below?: ReactNode }) {
  return <li className="border-t border-border"><div className="flex min-h-[54px] items-center gap-3.5 px-1"><Icon className="size-[22px] shrink-0 text-foreground/75" aria-hidden="true" /><span className="min-w-0 flex-1 text-[17px] font-medium">{label}</span><span className="text-muted-foreground tabular-nums">{count}</span>{children}</div>{below}</li>
}

/** How it is going, and how it went. A part in `uncounted` has no number that means anything. */
export function Sending<P extends string, T extends Plan<P>, N extends Progress<P>>({ parts, sending: { problem, retrying, retry, resume }, job: { plan, progress }, uncounted, onClose }: { parts: Parts<P>; sending: ReturnType<typeof useSending<P, T, N>>; job: { plan: T; progress: N }; uncounted?: P; onClose: () => void }) {
  useFileDrop()
  const wanted = parts.filter(([part]) => plan[part].length)
  const current = wanted.find(([part]) => progress.sent[part] < plan[part].length)?.[0]
  return <>
    <ul className="m-0 list-none p-0">
      {wanted.map(([part, label, icon]) => {
        const working = part === current && !problem, sent = progress.sent[part], done = sent === plan[part].length, total = counted(plan[part])
        const reached = done ? total - (progress.missed[part] ?? 0) : counted(plan[part].slice(0, sent)), count = part === uncounted ? '' : sent && reached < total ? `${reached.toLocaleString()} of ${total.toLocaleString()}` : total.toLocaleString()
        return <Row key={part} icon={icon} label={label} count={count} below={<>
          {part === 'addons' ? progress.failed.map(item => <div key={item.addon.url} className="ml-[41px] flex min-h-16 items-center gap-3.5 border-t border-border py-2">
            <AddonAvatar manifest={item.addon.manifest} sourceUrl={item.addon.url} fallback={item.addon.name} className="size-[42px] rounded-[11px] text-lg" />
            <div className="min-w-0 flex-1"><p className="truncate font-medium" title={item.addon.name}>{item.addon.name}</p><p className="text-[13.5px] text-destructive">{failure(item.error)}</p></div>
            <ActionButton aria-label={`Try ${item.addon.name} again`} disabled={Boolean(current && !problem) || retrying.includes(item.addon.url)} onClick={() => void retry(item)}>{retrying.includes(item.addon.url) ? 'Trying…' : 'Try again'}</ActionButton>
          </div>) : null}
          {part === current && problem ? <div role="alert" className="flex items-center gap-3 pb-3 pl-[41px]"><p className="min-w-0 flex-1 text-sm text-destructive">{problem}</p><ActionButton onClick={resume}>Try again</ActionButton></div> : null}
        </>}>
          <span className="grid w-6 place-items-center">{working ? <LoaderCircle className="size-5 animate-spin text-primary-text" aria-hidden="true" /> : done ? <Check className="size-5 text-emerald-700 dark:text-emerald-400" aria-label="Done" /> : null}</span>
        </Row>
      })}
    </ul>
    {current ? <div role="progressbar" aria-label={parts.find(([part]) => part === current)![1]} aria-valuemin={0} aria-valuemax={plan[current].length} aria-valuenow={progress.sent[current]} className="-mt-2 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${progress.sent[current] / plan[current].length * 100}%` }} /></div>
      : <Button type="button" autoFocus className={wideButton} onClick={onClose}>Done</Button>}
  </>
}
