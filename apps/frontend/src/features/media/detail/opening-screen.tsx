import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Play } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { addonsQuery, defaultWatchState, findWatchState, watchDataQuery } from '@/api/queries'
import { buttons } from '@/features/controller/buttons'
import type { MediaPreview } from '@/api/types'
import { AddonAvatar } from '@/components/addon-avatar'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useShownTitle } from '../spoilers'
import { streamAddon } from './addon-name'
import { reconcilePlaybackPosition } from './playback-session'
import { formatTimestamp } from './player/format-timestamp'
import { describeStream } from './stream-metadata'
import type { PlaybackTarget, PlayableStream } from './types'

const quietMs = 3000
const fadeMs = 400

type OpeningPhase = 'settings' | 'player' | 'position' | 'source' | 'starting'
/** What the player reports to the opening screen while it works towards a first frame. */
export type OpeningState = {
  active: boolean
  phase: OpeningPhase
  /** Shown at once in place of the phase, such as while recovering from a failed source. */
  message: string | null
  stream: PlayableStream
}

type Props = {
  open: boolean
  media: MediaPreview
  target: PlaybackTarget
  state: OpeningState
  /** False until Wadi knows it will play this itself rather than hand it to another player. */
  playsHere: boolean
  onBack: () => void
  onChangeSource: () => void
}

/** The one screen between choosing a source and its first frame. It outlives every phase in between. */
export function OpeningScreen(props: Props) {
  const { open } = props
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true)
  useEffect(() => {
    if (open) return
    const timer = setTimeout(() => setMounted(false), fadeMs)
    return () => clearTimeout(timer)
  }, [open])
  return mounted ? <OpeningContent {...props} /> : null
}

function OpeningContent({ open, media, target, state, playsHere, onBack, onChangeSource }: Props) {
  const [quiet, setQuiet] = useState(true)
  useEffect(() => {
    const timer = setTimeout(() => setQuiet(false), quietMs)
    return () => clearTimeout(timer)
  }, [])
  const addons = useQuery(addonsQuery())
  const { addon, name: addonName } = streamAddon(addons.data, state.stream)
  // Reads what the player fetches; it never asks for it a second time.
  const watchData = useQuery(watchDataQuery(target.mediaType, target.mediaId, false))
  const watch = findWatchState(watchData.data, target.videoId) ?? defaultWatchState(target.mediaType, target.mediaId, target.videoId)
  const position = watch.watched ? 0 : reconcilePlaybackPosition(target, watch)
  const progress = watch.duration_seconds ? Math.min(1, position / watch.duration_seconds) : 0
  const title = useShownTitle(target), label = episodeLine(target.episodeContext && { ...target.episodeContext, title })
  const description = describeStream(state.stream) ?? addonName ?? 'This source'
  const status = state.message ?? (quiet ? '' : phaseLine(state.phase, addonName))

  return (
    <div className="opening-screen absolute inset-0 z-30 flex flex-col justify-between" data-open={open} inert={!open} data-rest="" ref={buttons(() => ({ y: playsHere ? { label: 'Sources', run: onChangeSource } : undefined }))}>
      <Backdrop sources={[media.raw.background, media.poster]} />
      {/* The player's Back is centred against its two-line episode title. */}
      <div className="player-top-controls p-4 sm:p-6">
        <div className={cn('flex w-fit items-center', target.episodeContext && 'min-h-[54px]')}><Button variant="ghost" size="icon-lg" type="button" onClick={onBack} aria-label="Back"
          className="size-11 rounded-full border-0 bg-black/55 text-white hover:bg-white/15 hover:text-white dark:hover:bg-white/15 focus-visible:bg-white/15 focus-visible:text-white focus-visible:ring-white/30 [&_svg]:size-[22px]">
          <ArrowLeft aria-hidden="true" />
        </Button></div>
      </div>

      <div className="player-bottom-controls grid gap-1 px-4 pb-4 sm:px-6 sm:pb-6">
        <div className="opening-title">
          <Title media={media} />
          {label ? <p>{label}</p> : null}
        </div>
        {/* The same boxes as the player's own scrubber and toolbar, so nothing moves when they take over. */}
        <div className={cn('opening-scrubber content-center', !playsHere && 'invisible')} aria-hidden="true">
          <div className="opening-track h-1.5 overflow-hidden rounded-full"><span style={{ width: `${progress * 100}%` }} /></div>
        </div>
        <div className="px-1 py-1">
          <div className="opening-toolbar">
            <span className={cn('opening-time', !playsHere && 'invisible')}>
              <Play aria-hidden="true" />
              {position > 0 ? <span>{formatTimestamp(position)}</span> : null}
            </span>
            <p role="status" aria-label="Loading stream" className="opening-status">{status}</p>
            {playsHere ? (
              <button type="button" className="opening-source" onClick={onChangeSource}
                aria-label={`${description}${addonName && addonName !== description ? ` from ${addonName}` : ''}, Change source`}>
                <AddonAvatar manifest={addon?.manifest} sourceUrl={addon?.source_url} fallback={addonName ?? 'S'} />
                <span className="truncate">{description}</span>
                <strong>Change</strong>
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}

/** Paints straight away when the detail page already loaded the picture, and fades in when it did not. */
export function Backdrop({ sources }: { sources: unknown[] }) {
  const [failed, setFailed] = useState<string[]>([])
  const src = sources.find((source): source is string => typeof source === 'string' && Boolean(source) && !failed.includes(source))
  return (
    <div className="opening-backdrop" aria-hidden="true">
      {src ? <BackdropImage key={src} src={src} onError={() => setFailed(previous => [...previous, src])} /> : null}
    </div>
  )
}

function BackdropImage({ src, onError }: { src: string; onError: () => void }) {
  const ref = useRef<HTMLImageElement>(null)
  const [ready, setReady] = useState<'cached' | 'loaded' | null>(null)
  useLayoutEffect(() => {
    if (ref.current?.complete && ref.current.naturalWidth > 0) setReady('cached')
  }, [])
  return <img ref={ref} src={src} alt="" decoding="sync" data-ready={ready ?? undefined} onLoad={() => setReady(current => current ?? 'loaded')} onError={onError} />
}

function Title({ media }: { media: MediaPreview }) {
  const logo = typeof media.raw.logo === 'string' ? media.raw.logo : ''
  const [failedLogo, setFailedLogo] = useState('')
  if (logo && logo !== failedLogo) return <img className="opening-logo" src={logo} alt={media.name} onError={() => setFailedLogo(logo)} />
  // Until its details load, a title is only known by its ID.
  return media.name !== media.id ? <h1>{media.name}</h1> : null
}

function episodeLine(episode: PlaybackTarget['episodeContext']) {
  if (!episode) return null
  const number = [episode.season ? `S${episode.season}` : null, episode.episode === null ? null : `E${episode.episode}`].filter(Boolean).join(' ')
  return [number, episode.title].filter(Boolean).join(', ')
}

function phaseLine(phase: OpeningPhase, addonName?: string) {
  switch (phase) {
    case 'settings': return 'Loading your playback settings'
    case 'player': return 'Getting the player ready'
    case 'position': return 'Finding where you left off'
    case 'source': return `Waiting for ${addonName ?? 'the source'}`
    case 'starting': return 'Starting the video'
  }
}
