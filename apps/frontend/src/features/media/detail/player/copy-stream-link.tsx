import { Check, Copy } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { Button } from '@/components/ui/button'
import { useCopyLink } from '../use-copy-link'

const bubble = 'absolute bottom-full right-0 mb-10 w-max max-w-[85vw] rounded-lg bg-black/88 px-3 py-2 text-white'

export function CopyStreamLink({ url }: { url?: string | null }) {
  const { status, copy, reset } = useCopyLink(url)
  return <div className="relative grid gap-2 text-sm">
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" variant="ghost" size="icon-sm" className="rounded-full text-white hover:bg-white/14 focus-visible:ring-white/30" aria-label="Copy link" disabled={!url || status === 'copying'}
            onClick={() => void copy()}>{status === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}</Button>
        </TooltipTrigger>
        <TooltipContent className="dark">Copy link</TooltipContent>
      </Tooltip>
    </TooltipProvider>
    {!url ? <p role="status" className={bubble}>This source has no link to copy.</p> : status === 'copied' ? <p role="status" className={bubble}>Link copied.</p> : null}
    {status === 'fallback' ? <div className="absolute bottom-full right-0 z-30 mb-2 w-[min(320px,85vw)] rounded-lg border bg-background p-3 text-foreground shadow-lg">
      <CopyByHand url={url} onClose={reset} />
    </div> : null}
  </div>
}

export function CopyByHand({ url, onClose }: { url?: string | null; onClose: () => void }) {
  return <div className="grid gap-2 text-sm">
    <p role="alert">Could not copy the link. Select it and copy it yourself.</p>
    <textarea aria-label="Link" readOnly value={url ?? ''} className="w-full rounded border border-border bg-transparent p-2" onFocus={event => event.currentTarget.select()} />
    <Button variant="secondary" onClick={onClose}>Close</Button>
  </div>
}
