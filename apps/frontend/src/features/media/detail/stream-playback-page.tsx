import { useDeviceStore } from '@/store/device-store'
import { lazy, Suspense, useCallback, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { playbackPreferencesQuery } from '@/api/queries'
import type { MediaPreview } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { OpeningScreen, type OpeningState } from './opening-screen'
import { usePlayerFullscreen } from '@/lib/keyboard'
import { getStreamUrl } from './stream-playback'
import type { PlaybackTarget, PlayableStream } from './types'
const MediaPlayerPage = lazy(() => import('./player').then(module => ({ default: module.MediaPlayerPage })))
function ExternalPlaybackPage({ media, stream, target, onBack }: {
  media: MediaPreview; stream: PlayableStream; target: PlaybackTarget;
  onPlaybackChange?: (stream: PlayableStream, target: PlaybackTarget) => void;
  onBack: () => void;
}) {
  const url = getStreamUrl(stream)
  const [status, setStatus] = useState('')
  return <Dialog open onOpenChange={open => { if (!open) onBack() }}>
    <DialogContent className="sm:max-w-lg">
      <DialogTitle>{media.name}</DialogTitle>
      <DialogDescription>{target.episodeContext?.title ?? 'Copy the link to this source'}</DialogDescription>
      <textarea aria-label="Link" readOnly value={url ?? ''} rows={3} className="w-full resize-none rounded-lg border border-border p-3 text-sm [overflow-wrap:anywhere]" onFocus={event => event.currentTarget.select()} />
      <p role="status" className="text-sm text-muted-foreground">{status || (!url ? 'This source has no link to copy.' : '')}</p>
      <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onBack}>Back</Button><Button disabled={!url} onClick={() => {
        if (url) void navigator.clipboard?.writeText(url).then(() => setStatus('Copied')).catch(() => setStatus('Select the link and copy it manually.'))
        if (!navigator.clipboard) setStatus('Select the link and copy it manually.')
      }}>{status === 'Copied' ? 'Copied' : 'Copy link'}</Button></div>
    </DialogContent>
  </Dialog>
}
export function StreamPlaybackPage(props: Parameters<typeof ExternalPlaybackPage>[0]) {
  usePlayerFullscreen()
  const tvMode = useDeviceStore(state => state.tvMode)
  const prefs = useQuery(playbackPreferencesQuery)
  const playable = Boolean(props.stream.url && /^https?:\/\//i.test(props.stream.url))
  if (tvMode && !playable) return <div className="p-8"><h1>This source can't play inside Wadi</h1><p>Choose one with a direct link to the video.</p><Button data-tv-default onClick={props.onBack}>Back to sources</Button></div>
  if (!playable || !tvMode && !prefs.isLoading && prefs.data?.stream_action !== 'internal') return <ExternalPlaybackPage {...props} />
  return <InternalPlayback key={props.target.videoId ?? props.target.mediaId} {...props} playsHere={tvMode || !prefs.isLoading} />
}

/** Keeps one opening screen above the player from the first render until the first frame. */
function InternalPlayback({ playsHere, ...props }: Parameters<typeof ExternalPlaybackPage>[0] & { playsHere: boolean }) {
  const [opening, setOpening] = useState<OpeningState>({ active: true, phase: 'player', message: null, stream: props.stream })
  const [sourcesOpen, setSourcesOpen] = useState(false)
  // While fading out, keep showing what was there instead of the player's next phase.
  const onOpeningChange = useCallback((next: OpeningState) => setOpening(previous => next.active ? next : { ...previous, active: false }), [])
  return <div className="dark relative isolate h-dvh overflow-hidden bg-[#0c0e12] text-white">
    {playsHere ? <Suspense fallback={null}><MediaPlayerPage {...props} sourcesOpen={sourcesOpen} onSourcesOpenChange={setSourcesOpen} onOpeningChange={onOpeningChange} /></Suspense> : null}
    <OpeningScreen open={opening.active} media={props.media} target={props.target} state={playsHere ? opening : { ...opening, phase: 'settings' }} playsHere={playsHere}
      onBack={props.onBack} onChangeSource={() => setSourcesOpen(true)} />
  </div>
}
