import { Copy, Ellipsis, Languages, Play, Volume2 } from 'lucide-react'
import { memo, useState, type ReactNode } from 'react'
import type { AddonRecord } from '@/api/types'
import { AddonAvatar } from '@/components/addon-avatar'
import { Button } from '@/components/ui/button'
import { isDirectStream } from './auto-pick'
import { CopyByHand } from './player/copy-stream-link'
import { sourceFacts } from './source-facts'
import { parseStreamMetadata } from './stream-metadata'
import { getStreamUrl } from './stream-playback'
import type { PlayableStream } from './types'
import { useCopyLink } from './use-copy-link'

type Props = {
  stream: PlayableStream
  addon?: AddonRecord
  /** Says the resolution as well, for a row that isn't under a heading for it. */
  whole?: boolean
  /** Tells it apart from a row that otherwise reads the same. */
  hint?: string
  /** The large first row, with the one reason it is there. */
  best?: string
  /** Stands out in place of a fact, such as "Playing now". */
  note?: ReactNode
  /** Left out for the source that is already playing. */
  onPlay?: (stream: PlayableStream) => void
}

/** One source: what it looks and sounds like, how big it is and which addon has it. Its raw name is behind the details button. */
export const SourceRow = memo(function SourceRow({ stream, addon, whole = true, hint, best, note, onPlay }: Props) {
  const [open, setOpen] = useState(false)
  const addonName = addon?.manifest.name
  const facts = sourceFacts(stream, addonName, whole)
  const url = getStreamUrl(stream)
  const kind = !url ? 'Unavailable' : isDirectStream(stream) ? null : stream.infoHash ? 'Torrent' : 'Opens in another app'
  const title = [facts.title, facts.extra].filter(Boolean).join(' ')
  const label = [title, note, facts.sound, facts.languages, hint, kind, facts.size, best, addonName && `from ${addonName}`].filter(item => typeof item === 'string' && item).join(', ')
  const avatar = <AddonAvatar manifest={addon?.manifest} sourceUrl={addon?.source_url} fallback={addonName ?? 'S'} className="source-logo" />
  const words = <span className="source-words">
    <span className="source-title">{facts.title}{facts.extra && !best ? <span> {facts.extra}</span> : null}</span>
    <span className="source-facts">
      {note ? <span className="source-note">{note}</span> : null}
      {facts.sound ? <span><Volume2 aria-hidden="true" />{facts.sound}</span> : null}
      {facts.languages ? <span><Languages aria-hidden="true" />{facts.languages}</span> : null}
      {best && facts.size ? <span>{facts.size}</span> : null}
      {hint ? <span className="source-hint">{hint}</span> : null}
      {kind ? <span>{kind}</span> : null}
    </span>
  </span>
  const content = best
    ? <>{words}<span className="source-play"><Play aria-hidden="true" /></span><span className="source-reason">{avatar}{best}</span></>
    : <>{avatar}{words}{facts.size ? <span className="source-size">{facts.size}</span> : null}</>

  return (
    <div className="source-row" data-best={best ? '' : undefined} data-playing={onPlay ? undefined : ''} data-open={open || undefined}
      onContextMenu={event => { if (!(event.target instanceof Element) || !event.target.closest('.source-details')) { event.preventDefault(); setOpen(true) } }}>
      <div className="relative">{onPlay
        ? <button type="button" className="source-main" data-source aria-label={label} disabled={!url} onClick={() => onPlay(stream)}>{content}</button>
        : <div className="source-main">{content}</div>}
      <button type="button" className="source-more" aria-label={`Details of ${title}`} aria-expanded={open} onClick={() => setOpen(!open)}><Ellipsis aria-hidden="true" /></button></div>
      {open ? <SourceDetails stream={stream} addonName={addonName} /> : null}
    </div>
  )
})

function SourceDetails({ stream, addonName }: { stream: PlayableStream; addonName?: string }) {
  const { name, title, description, filename } = parseStreamMetadata(stream).raw
  const link = isDirectStream(stream) ? stream.url : null
  const { status, copy, reset } = useCopyLink(link)
  return (
    <div className="source-details">
      {[...new Set([name, title, description])].map(text => text ? <p key={text}>{text}</p> : null)}
      {filename && filename !== title ? <p>{filename}</p> : null}
      <div>
        <span>{addonName ? `From ${addonName}` : 'From an addon that is no longer installed'}</span>
        {link ? <Button variant="secondary" size="sm" disabled={status === 'copying'} onClick={() => void copy()}><Copy aria-hidden="true" />{status === 'copied' ? 'Copied' : 'Copy link'}</Button> : null}
      </div>
      {status === 'fallback' ? <CopyByHand url={link} onClose={reset} /> : null}
    </div>
  )
}
