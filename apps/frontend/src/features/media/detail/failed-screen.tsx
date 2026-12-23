import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ChevronRight, ExternalLink, RotateCw, SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import { addonsQuery } from '@/api/queries'
import type { MediaPreview, PlaybackPreferences } from '@/api/types'
import { AddonAvatar } from '@/components/addon-avatar'
import { DesktopDownload } from '@/components/desktop-download'
import { Button } from '@/components/ui/button'
import { streamAddon } from './addon-name'
import { externalPlayers, openExternalPlayback } from './external-players'
import { Backdrop } from './opening-screen'
import { failureDetail, localFailure, needsConversion } from './provider-status'
import { sourceFacts, tellApart } from './source-facts'
import { SourceRow } from './source-row'
import type { PlayableStream } from './types'

type Props = {
  media: MediaPreview
  /** Every source that failed for this video, oldest first. */
  tried: Array<{ stream: PlayableStream; reason: string }>
  untried: PlayableStream[]
  loadingSources: boolean
  /** Set when the video was already playing, such as "Playback stopped at 42:10". */
  stopped: string | null
  /** Null where another app cannot take the link, such as on a TV. */
  external: { stream: PlayableStream; preferences: PlaybackPreferences } | null
  /** Turns conversion on for this computer. Only given while it is off. */
  onEnableConversion?: () => void
  onRetry: () => void
  onSelect: (stream: PlayableStream) => void
  onAllSources: () => void
  onBack: () => void
}

/** Shown once nothing is left to try automatically: what was tried, why it failed and what to do next. */
export function FailedScreen({ media, tried, untried, loadingSources, stopped, external, onEnableConversion, onRetry, onSelect, onAllSources, onBack }: Props) {
  const addons = useQuery(addonsQuery())
  const [externalError, setExternalError] = useState('')
  const local = localFailure(tried.at(-1)?.reason ?? '')
  const title = local?.title ?? (stopped ?? (tried.length > 1 ? 'None of these would start' : "This source wouldn't start"))
  const player = externalPlayers.find(item => item.id === external?.preferences.external_player_preset)
  const playerName = player && !['choose', 'custom', 'm3u'].includes(player.id) ? player.label : 'another player'
  const conversion = onEnableConversion && tried.some(item => needsConversion(item.reason))
  const hints = tellApart(untried)
  const avatar = (stream: PlayableStream) => {
    const { addon, name } = streamAddon(addons.data, stream)
    return <AddonAvatar manifest={addon?.manifest} sourceUrl={addon?.source_url} fallback={name ?? 'S'} />
  }

  return (
    <section className="failed-screen absolute inset-0 z-10" aria-labelledby="failed-title" data-tv-focus-scope="failed">
      <Backdrop sources={[media.raw.background, media.poster]} />
      <div className="player-top-controls p-4 sm:p-6"><Button variant="ghost" size="icon-lg" type="button" data-tv-back onClick={onBack} aria-label="Back"
        className="size-11 rounded-full border-0 bg-black/55 text-white hover:bg-white/15 hover:text-white dark:hover:bg-white/15 focus-visible:bg-white/15 focus-visible:text-white focus-visible:ring-white/30 [&_svg]:size-[22px]">
        <ArrowLeft aria-hidden="true" />
      </Button></div>
      <div className="failed-body">
        <div role="alert">
          <h1 id="failed-title">{title}</h1>
          {local ? <p className="failed-note">{local.advice}</p> : (
            <ul className="failed-tried">
              {tried.map(({ stream, reason }, index) => (
                <li key={index}>{avatar(stream)}<strong>{sourceFacts(stream, streamAddon(addons.data, stream).name).title}</strong><span>{failureDetail(reason)}</span></li>
              ))}
            </ul>
          )}
        </div>
        <div className="failed-actions">
          {conversion ? <Button size="lg" onClick={onEnableConversion}><SlidersHorizontal aria-hidden="true" />Turn on conversion</Button> : null}
          <Button size="lg" variant="ghost" className="failed-action" data-tv-default onClick={onRetry}><RotateCw aria-hidden="true" />{tried.length > 1 && !local ? 'Try these again' : 'Try again'}</Button>
          {external?.stream.url ? (
            <Button size="lg" variant="ghost" className="failed-action" onClick={() => {
              setExternalError('')
              void openExternalPlayback(external.stream.url!, external.preferences)
                .catch(error => setExternalError(error instanceof Error ? error.message : 'Could not open that player.'))
            }}><ExternalLink aria-hidden="true" />{player?.id === 'm3u' ? 'Download playlist' : `Open in ${playerName}`}</Button>
          ) : null}
          {external?.stream.externalUrl ? <Button size="lg" variant="ghost" className="failed-action" asChild><a href={external.stream.externalUrl} target="_blank" rel="noreferrer"><ExternalLink aria-hidden="true" />Open it elsewhere</a></Button> : null}
          <DesktopDownload />
          {externalError ? <p role="alert">{externalError}</p> : null}
        </div>
        {local ? null : (
          <div className="failed-sources">
            <h2>{untried.length ? "Haven't tried yet" : loadingSources ? 'Looking for other sources' : 'No other matching sources'}</h2>
            {untried.map((stream, index) => <SourceRow key={index} stream={stream} addon={streamAddon(addons.data, stream).addon} hint={hints.get(stream)} onPlay={onSelect} />)}
            <button type="button" className="failed-all" onClick={onAllSources}>All sources<ChevronRight aria-hidden="true" /></button>
          </div>
        )}
      </div>
    </section>
  )
}
