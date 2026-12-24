import { Captions, ChevronRight, Gauge, Languages, RotateCw, Shuffle, VolumeX, X, type LucideIcon } from 'lucide-react'
import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogDescription, DialogTitle, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { SettingsSelect } from '@/components/ui/settings-select'
import { useSourcesBelow } from '@/hooks/use-media-query'
import type { RankedSource } from '../auto-pick'
import { failureDetail } from '../provider-status'
import { SourceList } from '../source-list'
import { SourceRow } from '../source-row'
import { parseStreamMetadata, resolutionLabel } from '../stream-metadata'
import type { PlaybackTarget, PlayableStream } from '../types'
import type { Sources } from '../use-streams'
import { quickFixes } from './quick-fixes'

type Props = {
  open: boolean; onOpenChange: (open: boolean) => void
  sources: Sources; ranked: RankedSource[]
  playing: PlayableStream
  /** This device can't play the sound of what is on. */
  silent?: boolean
  /** Such as "Playing now". */
  status: string
  failures: Array<{ url: string | undefined; stream: PlayableStream; reason: string }>
  /** The language someone wants to hear. */
  language: string
  quality: number | null; onQuality: (resolution: number | null) => void
  /** Null when this source doesn't say which release it is. */
  keepRelease: boolean | null; onKeepRelease: (keep: boolean) => void
  target: PlaybackTarget
  onSelect: (stream: PlayableStream) => void
  /** Changes to a smaller source, and stays with that quality. */
  onSmaller: (stream: PlayableStream) => void
  onTryAnother?: () => void
}

/** Every source for the video that is playing, beside it. */
export function SourceDrawer(props: Props) {
  const sheet = useSourcesBelow()
  return <Dialog modal={false} open={props.open} onOpenChange={props.onOpenChange}>
    {/* The video beside it stays in use, so pressing that doesn't close this. */}
    <ReturnFocusDialogContent data-beside="" className="dark player-sheet source-drawer" sheet={sheet} showCloseButton={false} onInteractOutside={event => event.preventDefault()}>
      <Contents {...props} />
    </ReturnFocusDialogContent>
  </Dialog>
}

function Contents({ sources, ranked, playing, silent, status, failures, language, quality, onQuality, keepRelease, onKeepRelease, target, onSelect, onSmaller, onTryAnother }: Props) {
  const fixes = useMemo(() => quickFixes(ranked, playing, language, failures.map(failure => failure.url), silent), [ranked, playing, language, failures, silent])
  const resolutions = useMemo(() => [...new Set([...ranked.filter(row => row.eligible).map(row => row.stream), playing].flatMap(stream => parseStreamMetadata(stream).resolution.value ?? []))].sort((a, b) => b - a), [ranked, playing])
  const addonOf = (stream: PlayableStream) => sources.addons.find(item => item.addon.id === stream.addon_id)?.addon
  const current = parseStreamMetadata(playing).resolution.value
  const others = failures.filter(failure => failure.url !== playing.url)
  const { buffering, subtitles, sound } = fixes
  // First when Wadi knows that is the trouble.
  const noSound = sound ? <FixRow icon={VolumeX} title="No sound" becomes={sound.becomes} onClick={() => onSelect(sound.stream)} /> : null
  return <>
    <div className="source-drawer-title">
      <DialogTitle>Sources</DialogTitle>
      <Button type="button" variant="ghost" size="icon" aria-label="Look for sources again" disabled={sources.isFetching} onClick={() => void sources.refetch()}><RotateCw aria-hidden="true" /></Button>
      <DialogClose asChild><Button type="button" variant="ghost" size="icon" aria-label="Close"><X aria-hidden="true" /></Button></DialogClose>
    </div>
    <DialogDescription className="sr-only">Another source carries on from the same place.</DialogDescription>
    <SourceRow stream={playing} addon={addonOf(playing)} note={status} />
    {buffering || sound || fixes.language || subtitles || onTryAnother ? <section aria-label="Something wrong?" className="source-fixes">
      <h3 className="source-heading">Something wrong?</h3>
      {silent ? noSound : null}
      {buffering ? <FixRow icon={Gauge} title="Keeps buffering" becomes={buffering.becomes} onClick={() => onSmaller(buffering.stream)} /> : null}
      {silent ? null : noSound}
      {fixes.language ? <FixRow icon={Languages} title="Wrong language" becomes={fixes.language.becomes} onClick={() => onSelect(fixes.language!.stream)} /> : null}
      {subtitles ? <FixRow icon={Captions} title="Subtitles out of sync" becomes={subtitles.becomes} onClick={() => onSelect(subtitles.stream)} /> : null}
      {onTryAnother ? <FixRow icon={Shuffle} title="Something else" becomes="Next best match" onClick={onTryAnother} /> : null}
    </section> : null}
    <div className="source-options">
      <label>Quality<SettingsSelect aria-label="Playback quality" className="w-44" value={quality === null ? 'auto' : String(quality)} disabled={!sources.data.length} onValueChange={value => onQuality(value === 'auto' ? null : Number(value))}>
        <option value="auto">Auto{current ? ` (${resolutionLabel(current)} now)` : ''}</option>
        {resolutions.map(resolution => <option key={resolution} value={resolution}>{resolutionLabel(resolution)}</option>)}
      </SettingsSelect></label>
      {keepRelease !== null ? <label>Keep this release for the season<input type="checkbox" checked={keepRelease} onChange={event => onKeepRelease(event.target.checked)} /></label> : null}
    </div>
    {others.length ? <section aria-label="Didn't play">
      <h3 className="source-heading">Didn't play <span>{others.length}</span></h3>
      {others.map(({ stream, reason }) => <SourceRow key={stream.url} stream={stream} addon={addonOf(stream)} note={failureDetail(reason)} onPlay={onSelect} />)}
    </section> : null}
    <SourceList sources={sources} target={target} best={false} without={[playing.url, ...others.map(failure => failure.url)]} onPlay={onSelect} />
  </>
}

function FixRow({ icon: Icon, title, becomes, onClick }: { icon: LucideIcon; title: string; becomes: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} aria-label={`${title}: ${becomes}`}><Icon aria-hidden="true" /><strong>{title}</strong><span>{becomes}</span><ChevronRight aria-hidden="true" /></button>
}
