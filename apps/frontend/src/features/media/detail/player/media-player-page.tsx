import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, LoaderCircle } from 'lucide-react'
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { introDbPreferencesQuery } from '@/api/introdb'
import { addonsQuery, episodesQuery, playbackPreferencesQuery, watchDataQuery } from '@/api/queries'
import type { MediaPreview } from '@/api/types'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/toast-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import { buttons } from '@/features/controller/buttons'
import { desktopBridge } from '@/lib/desktop'
import { stateBlock } from '@/lib/styles'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/app-store'
import { useDeviceStore } from '@/store/device-store'
import { usePlaybackDefaults } from '@/store/use-playback-defaults'
import { hasSeen, useShownTitle, useSpoilers } from '../../spoilers'
import { nextReleasedEpisode } from '../auto-pick'
import { watchStates } from '../episodes'
import { FailedScreen } from '../failed-screen'
import type { OpeningState } from '../opening-screen'
import { savePlaybackPosition } from '../playback-session'
import { soundProblem } from '../provider-status'
import { pictureFacts } from '../stream-metadata'
import { normalizePlaybackPreferences } from '../stream-playback'
import type { Episode, PlaybackTarget, PlayableStream } from '../types'
import { playerButtons } from './controller-buttons'
import { PlayerCaptions } from './captions'
import { ChannelPlaybackContext } from './channel-playback'
import { CopyStreamLink } from './copy-stream-link'
import { episodeBadge } from './episode-badge'
import { EpisodeSheet } from './episode-sheet'
import { formatTimestamp } from './format-timestamp'
import { NextEpisodePrompt } from './next-episode-prompt'
import { PlayerChrome } from './player-chrome'
import { activeSegment, skipSegmentsQuery } from './skip-segments'
import { SourceDrawer } from './source-drawer'
import { canControlPlayback, type PlayerState } from './state'
import { shouldAsk, useNotedPauses } from './still-watching'
import { StillWatching } from './still-watching-screen'
import { languageName, normalizeLanguage } from './subtitle-utils'
import { toggleFullscreen } from './toggle-fullscreen'
import { TrackPanel, type TrackPage } from './track-panel'
import { useAudioChoice, useAudioTrack } from './use-audio-track'
import { useControlsVisible } from './use-controls-visible'
import { useDesktopPlayer } from './use-desktop-player'
import { useElsewhere } from './use-elsewhere'
import { useEpisodeChange } from './use-episode-change'
import { useFrozenFrame } from './use-frozen-frame'
import { useMediaSession } from './use-media-session'
import { useNextEpisode } from './use-next-episode'
import { usePlaybackResume } from './use-playback-resume'
import { usePlayerKeyboardShortcuts } from './use-player-keyboard-shortcuts'
import { usePlayerPreferences } from './use-player-preferences'
import { usePlayerSources } from './use-player-sources'
import { useAccountCheckpoints, useDeviceCheckpoints, useSavedProgress } from './use-saved-progress'
import { useSubtitles } from './use-subtitles'
import { useSystemSubtitles } from './use-system-subtitles'
import { useWebPlayer } from './use-web-player'

export function MediaPlayerPage({ media, stream: firstStream, target: firstTarget, onBack, onPlaybackChange, sourcesOpen, onSourcesOpenChange, onOpeningChange }: {
  sourcesOpen: boolean
  onSourcesOpenChange: (open: boolean) => void
  onOpeningChange: (state: OpeningState) => void
  onPlaybackChange?: (stream: PlayableStream, target: PlaybackTarget) => void
  media: MediaPreview
  stream: PlayableStream
  target: PlaybackTarget
  onBack: () => void
}) {
  /** `resumeAt` is where a source that takes over from another begins. */
  const [current, setCurrent] = useState<{ stream: PlayableStream; target: PlaybackTarget; resumeAt?: { position: number; playing: boolean } }>({ stream: firstStream, target: firstTarget })
  const { stream, target, resumeAt } = current, streamUrl = stream.url
  const { settings, ready: defaultsReady } = usePlaybackDefaults()
  const profileId = useAppStore(state => state.activeProfileId)
  const accountRevision = useAppStore(state => state.authRevision)
  const channel = useContext(ChannelPlaybackContext)
  const desktop = desktopBridge()
  const conversionEnabled = useDeviceStore(state => state.conversionEnabled)
  const setConversionEnabled = useDeviceStore(state => state.setConversionEnabled)
  const releaseCatalog = useQuery({ ...episodesQuery(target.mediaId, profileId), enabled: !target.channel && target.mediaType === 'series' && Boolean(profileId) })
  const episodes = releaseCatalog.data?.items ?? target.seriesEpisodes
  const spoilers = useSpoilers(), shownTitle = useShownTitle(target)
  const watchData = useQuery({ ...watchDataQuery(target.mediaType, target.mediaId), enabled: spoilers.hidesPicture(false) && !target.channel })
  const states = useMemo(() => watchStates(episodes ?? [], watchData.data?.items), [episodes, watchData.data])
  const introDbPreferences = useQuery(introDbPreferencesQuery(accountRevision))
  const introDbEnabled = !introDbPreferences.isError && introDbPreferences.data?.enabled === true
  const segments = useQuery(skipSegmentsQuery(target, introDbEnabled, accountRevision))
  const externalPreferences = useQuery(playbackPreferencesQuery)
  const playsHere = externalPreferences.data?.stream_action === 'internal'
  const addons = useQuery(addonsQuery())
  const { playbackState, updatePlaybackState, ...preferences } = usePlayerPreferences({ mediaType: target.mediaType, overrideMediaId: target.overrideMediaId ?? target.mediaId })

  const [upNext, setUpNext] = useState<{ episode: Episode; ask: boolean } | null>(null)
  const promptNext = useCallback((episode: Episode, ask: boolean) => setUpNext({ episode, ask }), [])
  /** Nothing plays, and nothing asks a provider for a stream, until this is answered. */
  const asking = Boolean(upNext?.ask) && settings.autoplayNext

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const { canvasRef: frozenRef, capture: freezeFrame, clear: clearFrozenFrame } = useFrozenFrame(videoRef)
  const resume = usePlaybackResume(target)
  const progress = useSavedProgress(target, settings)
  const saveProgress = progress.save
  const audioChoice = useAudioChoice(stream, playbackState, settings.language === 'any' ? null : settings.language)
  const endedRef = useRef<(() => void) | null>(null)
  const onEnded = useCallback(() => endedRef.current?.(), [])
  const playback = {
    videoRef, providerStream: stream, audioLanguage: audioChoice.language,
    savedPosition: resumeAt?.position ?? resume.savedPosition,
    watched: resumeAt ? false : resume.watched,
    autoPlay: resumeAt?.playing ?? true,
    onProgressCommit: saveProgress, onEnded, onTeardown: freezeFrame,
  }
  const webPlayer = useWebPlayer({ ...playback, source: !desktop && resume.ready ? streamUrl : undefined, audioTrackId: audioChoice.id })
  const desktopPlayer = useDesktopPlayer({ ...playback, source: desktop && resume.ready ? streamUrl : undefined, hints: stream.behaviorHints })
  const player = desktop ? desktopPlayer : webPlayer
  const { pause, play, setPlaybackSpeed } = player
  const audio = useAudioTrack(audioChoice, player.state, stream, player.setAudioTrack, updatePlaybackState)
  const subtitles = useSubtitles({
    target, stream, state: player.state, ready: preferences.ready !== false, audio: audio.selected?.language ?? null,
    addons: addons.data, preferences: playbackState, onChange: updatePlaybackState, time: player.state.currentTime,
  })
  useSystemSubtitles(videoRef, subtitles.cues, subtitles.sync)

  const [trackPage, setTrackPage] = useState<TrackPage | null>(null)
  const sources = usePlayerSources({
    stream, target, state: player.state, settings, enabled: defaultsReady && !asking, open: sourcesOpen, listed: trackPage !== null, resume,
    onSwitch(next, position, playing) {
      savePlaybackPosition(target, position)
      if (player.state.duration > 0) saveProgress(position, player.state.duration)
      setCurrent({ stream: next, target, resumeAt: { position, playing } })
      onSourcesOpenChange(false)
      onPlaybackChange?.(next, target)
    },
    onRetry(position) {
      setCurrent({ ...current, resumeAt: { position, playing: true } })
      player.retry()
    },
  })
  const { phase, episodeKey, message, described } = sources
  const elsewhere = useElsewhere({ open: trackPage !== null, sources, state: player.state, audio, subtitles, preferences: playbackState, usualLanguage: settings.language === 'any' ? null : settings.language, onChange: updatePlaybackState })
  const opening = phase === 'opening', failed = phase === 'failed', waiting = phase === 'waiting'
  // A new source for the same video starts out with no length or position of its own.
  const [known, setKnown] = useState({ episodeKey, duration: 0 })
  if (player.state.duration > 0 && (known.episodeKey !== episodeKey || known.duration !== player.state.duration)) setKnown({ episodeKey, duration: player.state.duration })
  const state: PlayerState = {
    ...player.state,
    error: failed ? player.state.error : null,
    duration: player.state.duration || (known.episodeKey === episodeKey && !player.state.live ? known.duration : 0),
    currentTime: player.state.currentTime || (player.state.status !== 'ready' && resumeAt ? resumeAt.position : 0),
  }

  const tracksOpen = trackPage !== null && !sourcesOpen && !opening && !failed && !asking
  // One panel at a time, and it doesn't come back by itself.
  if (trackPage && !tracksOpen) setTrackPage(null)

  const openingPhase = !resume.ready ? 'position' : player.state.duration > 0 ? 'starting' : 'source'
  useLayoutEffect(() => {
    onOpeningChange({ active: opening, phase: openingPhase, message, stream: described })
  }, [onOpeningChange, opening, openingPhase, message, described])
  // A source replaced while still opening never waits here, so its first frame clears the copy too.
  useEffect(() => { if (!waiting) clearFrozenFrame() }, [waiting, state.hasFrame, episodeKey, clearFrozenFrame])

  const nextEpisode = nextReleasedEpisode(episodes ?? [], target.videoId)
  const offerNext = useNextEpisode({ target, next: nextEpisode, settings, enabled: defaultsReady && playsHere, state: player.state, speed: playbackState.playbackSpeed, onPrompt: promptNext })
  useEffect(() => { endedRef.current = channel?.onEnded ?? offerNext }, [channel, offerNext])

  // An episode change saves the exact place. The whole second kept on this device goes before that, and the regular account save after it, no longer due.
  useDeviceCheckpoints(target, streamUrl, state)
  useEffect(() => { if (asking && player.state.playing) pause() }, [asking, player.state.playing, pause])
  useEffect(() => { setPlaybackSpeed(playbackState.playbackSpeed) }, [setPlaybackSpeed, playbackState.playbackSpeed])
  const episodeChange = useEpisodeChange({
    target, episodes, automatic: playsHere,
    onChange(nextStream, nextTarget) {
      saveProgress(player.state.currentTime, player.state.duration)
      if (onPlaybackChange) onPlaybackChange(nextStream, nextTarget)
      else setCurrent({ stream: nextStream, target: nextTarget })
      setUpNext(null)
    },
  })
  useAccountCheckpoints(progress, state)

  const controls = useControlsVisible()
  const [dragging, setDragging] = useState(false)
  const onTogglePlay = () => { setUpNext(null); player.toggle() }
  const onSeek = (seconds: number) => { setUpNext(null); void player.seek(seconds) }
  const onChangeSpeed = (speed: number) => { updatePlaybackState({ playbackSpeed: speed }); setPlaybackSpeed(speed) }
  const leave = () => { saveProgress(state.currentTime, state.duration); onBack() }
  const startNext = () => { if (upNext) episodeChange.start(upNext.episode); setUpNext(null) }
  usePlayerKeyboardShortcuts(
    { status: state.status, currentTime: state.currentTime, duration: state.duration, playbackSpeed: playbackState.playbackSpeed, volume: state.muted ? 0 : state.volume },
    { onTogglePlay, onSeek, onToggleMute: player.toggleMute, onVolumeChange: player.setVolume, onChangeSpeed, onToggleFullscreen: () => { if (!opening) toggleFullscreen() } },
  )
  useNotedPauses(state)
  useMediaSession({
    enabled: !desktop && state.status === 'ready',
    title: media.name,
    line: channel?.line ?? (target.episodeContext ? [episodeBadge(target.episodeContext), shownTitle].filter(Boolean).join(' · ') : undefined),
    artwork: media.background ?? media.poster ?? undefined,
    playing: state.playing, position: state.currentTime, duration: state.live ? 0 : state.duration, speed: playbackState.playbackSpeed,
    onPlay: () => { setUpNext(null); void play() }, onPause: pause, onSeek,
  })

  if (!streamUrl) return <NoLink stream={firstStream} onBack={onBack} />
  const panelOpen = sourcesOpen || tracksOpen
  /** Something in place of the video has to be answered. */
  const choosing = failed || asking || Boolean(channel) && sources.exhausted && state.status !== 'ready'
  return (
    <TooltipProvider>
      <div className="min-h-dvh bg-black">
        <div
          className="dark player-viewport group/player relative grid h-dvh overflow-hidden bg-black text-white"
          data-panel-open={panelOpen || undefined}
          data-rest={choosing ? undefined : ''}
          ref={buttons(focused => choosing ? {} : playerButtons(focused, { state: player.state, controls, onTogglePlay, onSeek, own: channel?.buttons }))}
          onPointerMove={controls.reveal}
          onPointerDown={controls.reveal}
          onClick={event => { if (event.target === event.currentTarget || event.target === videoRef.current) player.toggle() }}
        >
          <video ref={videoRef} playsInline className="m-auto block h-dvh w-screen bg-black object-contain" aria-label={`Playing ${media.name}`} />
          <canvas ref={frozenRef} hidden data-frozen-frame aria-hidden="true" className="pointer-events-none absolute inset-0 size-full bg-black object-contain" />

          {!opening && !failed && !state.hasVideo && canControlPlayback(player.state) ? (
            <div className="absolute inset-0 grid place-content-center text-center"><strong>{media.name}</strong><p className="text-white/50">Audio playback</p></div>
          ) : null}

          {waiting || phase === 'playing' && state.buffering ? (
            <div role="status" aria-label="Loading stream" className="player-waiting pointer-events-none absolute inset-0 z-[4] grid place-content-center justify-items-center gap-4 text-center">
              <LoaderCircle aria-hidden="true" className="size-9" />
              {message && !sources.exhausted ? <p>{message}</p> : state.reconnecting ? <p>Connection lost. Reconnecting…</p> : null}
            </div>
          ) : null}

          {failed && !channel && !asking ? (
            <FailedScreen
              media={media}
              tried={sources.tried}
              untried={sources.untried}
              loadingSources={sources.list.isFetching}
              stopped={!sources.shown ? null : state.live ? 'The channel stopped' : `Playback stopped at ${formatTimestamp(state.currentTime)}`}
              external={{ stream, preferences: normalizePlaybackPreferences(externalPreferences.data) }}
              onEnableConversion={desktop && !conversionEnabled ? () => { setConversionEnabled(true); sources.retry() } : undefined}
              onRetry={sources.retry}
              onSelect={next => sources.choose(next, null, true)}
              onAllSources={() => onSourcesOpenChange(true)}
              onBack={leave}
            />
          ) : null}

          {opening || failed || asking ? null : <PlayerChrome
            streamLink={streamUrl}
            onOpenSources={() => onSourcesOpenChange(!sourcesOpen)}
            sourceLabel={pictureFacts(described).resolution}
            sourcesOpen={sourcesOpen}
            skipSegment={introDbEnabled && state.status === 'ready' ? activeSegment(segments.data ?? [], state.currentTime, state.duration) : undefined}
            mediaName={media.name}
            state={state}
            channelLine={channel?.line}
            episodeContext={target.episodeContext ? { ...target.episodeContext, title: shownTitle } : null}
            hasEpisodeSwapper={Boolean(target.seriesEpisodes?.length)}
            forceVisible={controls.visible || !state.playing || episodeChange.open || panelOpen}
            onOpenEpisodeSwapper={() => { setUpNext(null); episodeChange.onOpenChange(true) }}
            onOpenTracks={() => { onSourcesOpenChange(false); setTrackPage(tracksOpen ? null : 'tracks') }}
            tracksOpen={tracksOpen}
            subtitleLabel={subtitles.selected ? languageName(subtitles.selected.language) : 'Off'}
            playbackSpeed={playbackState.playbackSpeed}
            onPlaybackSpeedChange={onChangeSpeed}
            onPictureInPicture={!desktop && document.pictureInPictureEnabled && state.hasVideo ? () => {
              void (document.pictureInPictureElement ? document.exitPictureInPicture() : videoRef.current?.requestPictureInPicture())?.catch(() => toast({ title: 'Could not open picture in picture.' }))
            } : undefined}
            onBack={leave}
            onTogglePlay={onTogglePlay}
            onSeek={onSeek}
            onDragging={setDragging}
            onVolumeChange={player.setVolume}
            onToggleMute={player.toggleMute}
          />}

          <PlayerCaptions text={subtitles.text || (tracksOpen && trackPage === 'style' ? 'This is how subtitles look.' : '')} value={playbackState} />

          <TrackPanel page={tracksOpen ? trackPage : null} onPage={setTrackPage} subtitles={subtitles} preferences={playbackState} onChange={updatePlaybackState}
            audio={audio} elsewhere={{ ...elsewhere, onPick: (type, row) => { setTrackPage(null); elsewhere.onPick(type, row) } }}
            onResetStyle={preferences.styled ? preferences.resetStyle : undefined}
            title={target.channel ? 'channel' : target.mediaType === 'series' ? 'show' : 'film'}
            onForget={preferences.customised || subtitles.chosen ? () => {
              subtitles.forget(); preferences.resetToDefaults()
              if (playbackState.preferredAudioLanguage || playbackState.preferredAudioTrackId) player.setAudioTrack(null)
            } : undefined} />

          <SourceDrawer open={sourcesOpen} onOpenChange={onSourcesOpenChange} target={target} sources={sources.list} ranked={sources.ranked}
            playing={described} silent={soundProblem(player.state.error ?? state.warning ?? '')} status={failed ? "Didn't play" : opening ? 'Opening' : 'Playing now'} failures={sources.failures}
            language={settings.language !== 'any' ? settings.language : normalizeLanguage(playbackState.preferredAudioLanguage ?? navigator.language).split('-')[0]}
            quality={sources.quality} onQuality={sources.chooseQuality}
            onSelect={next => sources.choose(next)} onSmaller={sources.chooseSmaller} onTryAnother={sources.tryAnother}
            keepRelease={sources.keepRelease} onKeepRelease={sources.setKeepRelease} />
          {sources.exhausted && !failed && !opening ? <div className="absolute inset-x-4 top-24 z-[6] rounded bg-black/80 p-3 text-sm" role="status">{sources.notice}<Button className="ml-3" onClick={() => onSourcesOpenChange(true)}>Choose source</Button></div> : null}
          {upNext && settings.autoplayNext && playsHere ? asking
            ? <StillWatching next={`Next: S${upNext.episode.season} E${upNext.episode.episode}${spoilers.hidesTitle(hasSeen(states.get(upNext.episode.id))) ? '' : `, ${upNext.episode.title}`}`} back="Back to the show" onKeep={startNext} onBack={leave} />
            : <NextEpisodePrompt key={upNext.episode.id} sourcesOpen={panelOpen} episode={spoilers.safe(upNext.episode, hasSeen(states.get(upNext.episode.id)))} seconds={settings.countdownSeconds}
              paused={dragging || settings.nextEpisodeLeadSeconds > 0 && player.state.currentTime < player.state.duration - 2 && (!state.playing || state.status !== 'ready')}
              onCancel={() => setUpNext(null)} onContinue={() => { if (shouldAsk(settings)) setUpNext({ ...upNext, ask: true }); else startNext() }} /> : null}
          {channel?.render({ state, seek: onSeek, controlsVisible: controls.visible || !state.playing, failed: failed || sources.exhausted && state.status !== 'ready', failures: sources.failures, stream: described, openSources: () => onSourcesOpenChange(true) })}
          <EpisodeSheet target={target} episodes={episodes ?? []} states={states} change={episodeChange} onSelect={episode => { setUpNext(null); episodeChange.start(episode) }} />

          <span className="absolute size-px overflow-hidden whitespace-nowrap [clip:rect(0,0,0,0)]" aria-live="polite">
            {state.status === 'ready' ? `Playing ${media.name}, ${Number.isFinite(state.duration) ? `${Math.round(state.duration / 60)} min` : 'Unknown duration'}` : null}
          </span>
        </div>
      </div>
    </TooltipProvider>
  )
}

function NoLink({ stream, onBack }: { stream: PlayableStream; onBack: () => void }) {
  return <div className="min-h-dvh bg-black">
    <div className={cn(stateBlock, 'min-h-dvh bg-black px-6')}>
      <strong>This source can't play here</strong>
      <CopyStreamLink url={stream.url} />
      <p>Wadi can only play sources with a direct link to the video.</p>
      {stream.externalUrl ? <Button size="sm" asChild><a href={stream.externalUrl} target="_blank" rel="noreferrer">Open it elsewhere</a></Button> : null}
      <Button variant="ghost" size="icon-lg" type="button" onClick={onBack} aria-label="Back"><ArrowLeft aria-hidden="true" /></Button>
    </div>
  </div>
}
