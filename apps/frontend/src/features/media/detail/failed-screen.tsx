import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ChevronRight, ExternalLink, Languages, RotateCw, SlidersHorizontal, Volume2 } from 'lucide-react'
import { useState } from 'react'
import { addonsQuery } from '@/api/queries'
import type { MediaPreview, PlaybackPreferences } from '@/api/types'
import { AddonAvatar } from '@/components/addon-avatar'
import { DesktopDownload } from '@/components/desktop-download'
import { Button } from '@/components/ui/button'
import { streamAddon } from './addon-name'
import { externalPlayers, openExternalPlayback } from './external-players'
import { Backdrop } from './opening-screen'
import { languageName } from './player/subtitle-utils'
import { failureDetail, localFailure, needsConversion } from './provider-status'
import { describeStream, parseStreamMetadata } from './stream-metadata'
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
  const avatar = (stream: PlayableStream) => {
    const { addon, name } = streamAddon(addons.data, stream)
    return <AddonAvatar manifest={addon?.manifest} sourceUrl={addon?.source_url} fallback={name ?? 'S'} />
  }
  const nameOf = (stream: PlayableStream) => {
    const { hdr, sourceQuality } = parseStreamMetadata(stream), description = describeStream(stream)
    const quality = !hdr.value && sourceQuality.value !== description ? sourceQuality.value : null
    return [description, quality].filter(Boolean).join(' ') || (streamAddon(addons.data, stream).name ?? 'This source')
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
                <li key={index}>{avatar(stream)}<strong>{nameOf(stream)}</strong><span>{failureDetail(reason)}</span></li>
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
          {external?.stream.externalUrl ? <Button size="lg" variant="ghost" className="failed-action" asChild><a href={external.stream.externalUrl} target="_blank" rel="noreferrer"><ExternalLink aria-hidden="true" />Open external stream</a></Button> : null}
          <DesktopDownload />
          {externalError ? <p role="alert">{externalError}</p> : null}
        </div>
        {local ? null : (
          <div className="failed-sources">
            <h2>{untried.length ? "Haven't tried yet" : loadingSources ? 'Looking for other sources' : 'No other matching sources'}</h2>
            {untried.map((stream, index) => {
              const metadata = parseStreamMetadata(stream)
              const channels = metadata.audioChannels.value === '2.0' ? 'Stereo' : metadata.audioChannels.value
              const languages = metadata.languages.value?.map(languageName).join(', ')
              return (
                <button type="button" key={index} onClick={() => onSelect(stream)}>
                  {avatar(stream)}
                  <span className="min-w-0">
                    <strong>{nameOf(stream)}{metadata.codec.value ? <> <em>{metadata.codec.value}</em></> : null}</strong>
                    {channels || languages ? <small>
                      {channels ? <span><Volume2 aria-hidden="true" />{channels}</span> : null}
                      {languages ? <span><Languages aria-hidden="true" />{languages}</span> : null}
                    </small> : null}
                  </span>
                  {metadata.sizeBytes.value ? <span className="tabular-nums">{(metadata.sizeBytes.value / 1e9).toFixed(1)} GB</span> : null}
                </button>
              )
            })}
            <button type="button" className="failed-all" onClick={onAllSources}>All sources<ChevronRight aria-hidden="true" /></button>
          </div>
        )}
      </div>
    </section>
  )
}
