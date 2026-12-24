import { SourceList } from '../source-list'
import { useSourcePick } from '../use-source-pick'
import { useStreams, prefetchStreams } from '../use-streams'
import { CopyStreamLink } from './copy-stream-link'
import { formatTimestamp } from './format-timestamp'
import { ProgressScrubber } from './progress-scrubber'
import { useFrozenFrame } from './use-frozen-frame'
import { streamAddon } from '../addon-name'
import { codecProblem, localFailure, recoveryLine } from '../provider-status'
import { externalPlayerName, openExternalPlayback } from '../external-players'
import { toast } from '@/components/ui/toast-context'
import { useIsPhone } from '@/hooks/use-media-query'
import type { OpeningState } from '../opening-screen'
import { FailedScreen } from '../failed-screen'
import { useMediabunnyPlayer } from './use-mediabunny-player'
import { usePlaybackResume } from './use-playback-resume'
import { PlayerCaptions } from './captions'
import { SpeedMenu } from './speed-menu'
import { TooltipButton } from './tooltip-button'
import { TrackPanel, type TrackPage } from './track-panel'
import { useAudioChoice, useAudioTrack } from './use-audio-track'
import { useSubtitles } from './use-subtitles'
import { useSkipPrompt } from './use-skip-prompt'
import { introDbPreferencesQuery } from '@/api/introdb'
import { activeSegment, skipLabels, skipSegmentsQuery, type SkipSegment } from './skip-segments'
import { useEpisodeAutoplay } from './use-episode-autoplay'
import { usePlaybackDefaults } from '@/store/use-playback-defaults'
import { useSourceHistory } from '@/store/source-history'
import { useSourceRanking } from '../use-source-ranking'
import { parseStreamMetadata, pictureFacts } from '../stream-metadata'
import { SourceDrawer } from './source-drawer'
import { useSourceRecovery } from './use-source-recovery'
import { nextReleasedEpisode, rankStreams } from '../auto-pick'
import { NextEpisodePrompt } from './next-episode-prompt'
import { noteInput, shouldAsk } from './still-watching'
import { StillWatching } from './still-watching-screen'
import { addonsQuery, episodesQuery } from '@/api/queries'
import { useDesktopPlayer } from './use-desktop-player'
import { ChannelPlaybackContext } from './channel-playback'
import { desktopBridge } from '@/lib/desktop'
import { playbackPreferencesQuery } from '@/api/queries'
import { normalizePlaybackPreferences } from '../stream-playback'
import { useDeviceStore } from '@/store/device-store'
import { Artwork } from '@/components/artwork'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  Cast,
  Captions,
  ChevronLeft,
  ChevronRight,
  Layers,
  LoaderCircle,
  Maximize,
  Pause,
  Play,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react'
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'


import {
  queryKeys,
  updateWatchProgress,
} from '@/api/queries'
import type { MediaPreview, WatchState } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TooltipProvider } from '@/components/ui/tooltip'
import { toggleAppFullscreen } from '@/lib/keyboard'
import { cn } from '@/lib/utils'
import { stateBlock } from '@/lib/styles'
import { useAppStore } from '@/store/app-store'

import { formatEpisodeReleaseDate, saveLastSeason } from '../series-url-state'
import { getChromecastTransport } from '../chromecast'
import { buildStreamProxyUrl } from '../stream-playback'
import type { Episode, PlaybackTarget, PlayableStream } from '../types'
import { acknowledgePlaybackPosition, savePlaybackPosition } from '../playback-session'
import { languageName, normalizeLanguage } from './subtitle-utils'
import { usePlayerKeyboardShortcuts } from './use-player-keyboard-shortcuts'
import { usePlayerPreferences } from './use-player-preferences'
import { canControlPlayback, type CastStateData, type PlayerState } from './state'

export function MediaPlayerPage({
  media,
  stream,
  target,
  onBack,
  onPlaybackChange,
  sourcesOpen: sourceSheetOpen,
  onSourcesOpenChange: setSourceSheetOpen,
  onOpeningChange,
}: {
  sourcesOpen: boolean
  onSourcesOpenChange: (open: boolean) => void
  onOpeningChange: (state: OpeningState) => void
  onPlaybackChange?: (stream: PlayableStream, target: PlaybackTarget) => void
  media: MediaPreview
  stream: PlayableStream
  target: PlaybackTarget
  onBack: () => void
}) {
  const { settings: autoSettings, ready: defaultsReady } = usePlaybackDefaults()
  const profileId = useAppStore(state => state.activeProfileId)
  const releaseCatalog = useQuery({ ...episodesQuery(target.mediaId, profileId), enabled: !target.channel && target.mediaType === "series" && Boolean(profileId) })
  const channel = useContext(ChannelPlaybackContext)
  const [upNext, setUpNext] = useState<Episode | null>(null)
  const [askFirst, setAskFirst] = useState(false)
  /** Nothing plays, and nothing asks a provider for a stream, until this is answered. */
  const asking = Boolean(upNext) && askFirst && autoSettings.autoplayNext
  const queryClient = useQueryClient()
  const [activeStream, setActiveStream] = useState(stream)
  const [activeTarget, setActiveTarget] = useState(target)
  const accountRevision = useAppStore(state => state.authRevision)
  const introDbPreferences = useQuery(introDbPreferencesQuery(accountRevision))
  const introDbEnabled = !introDbPreferences.isError && introDbPreferences.data?.enabled === true
  const segments = useQuery(skipSegmentsQuery(activeTarget, introDbEnabled, accountRevision))
  const rankingContext = useSourceRanking(activeTarget)
  const recordResult = useSourceHistory(state => state.record)
  const rememberFamily = useSourceHistory(state => state.rememberFamily)
  const [quality, setQuality] = useState<number | null>(null)
  const setFamilyChoice = useSourceHistory(state => state.setFamilyChoice)
  const keepFamily = rankingContext.preferBingeGroup ?? autoSettings.preferBingeGroup
  const [sourceResume, setSourceResume] = useState<{ url: string; position: number; playing: boolean } | null>(null)
  const streamUrl = activeStream.url
  const [needsSources, setNeedsSources] = useState(false)
  const currentSources = useStreams(activeTarget.mediaType, activeTarget.videoId ?? activeTarget.mediaId, defaultsReady && !asking && (autoSettings.autoRecover || sourceSheetOpen || needsSources))
  const rankedSources = useMemo(() => rankStreams(currentSources.data, autoSettings, rankingContext), [currentSources.data, autoSettings, rankingContext])
  const eligibleSources = useMemo(() => rankedSources.filter(row => row.eligible).map(row => row.stream), [rankedSources])
  const sourceCandidates = useMemo(() => eligibleSources.filter(candidate => quality === null || parseStreamMetadata(candidate).resolution.value === quality), [eligibleSources, quality])
  // Two addons can give the same link under different names.
  const describedStream = currentSources.data.includes(activeStream) ? activeStream : currentSources.data.find(candidate => candidate.url === streamUrl) ?? activeStream
  const externalPreferences = useQuery(playbackPreferencesQuery)
  /** Set when videos usually play in another app. */
  const elsewhere = externalPreferences.data?.stream_action === 'external' ? normalizePlaybackPreferences(externalPreferences.data) : null
  const desktop = desktopBridge()
  const conversionEnabled = useDeviceStore(state => state.conversionEnabled)
  const setConversionEnabled = useDeviceStore(state => state.setConversionEnabled)
  const proxiedStreamUrl = desktop ? undefined : streamUrl ? buildStreamProxyUrl(streamUrl) : undefined
  const resume = usePlaybackResume(activeTarget)
  const overrideMediaId = activeTarget.overrideMediaId ?? activeTarget.mediaId
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const { canvasRef: frozenRef, capture: freezeFrame, clear: clearFrozenFrame } = useFrozenFrame(desktop ? videoRef : canvasRef)
  const lastSavedRef = useRef(0)
  const progressMutateRef = useRef<((payload: { position: number; duration?: number | null; target: PlaybackTarget; submittedAt: number; profileId: string | null }) => void) | null>(null)
  const castTransport = useMemo(() => getChromecastTransport(), [])
  const [castConnected, setCastConnected] = useState(false)
  const [castReady, setCastReady] = useState(false)
  const [castUnavailableReason, setCastUnavailableReason] = useState<string | null>(null)
  const castStartPosition = useRef(channel?.startAt ?? 0)
  const [castState, setCastState] = useState<CastStateData>({})
  const [castUrl, setCastUrl] = useState<string>()
  const [episodeSheetOpen, setEpisodeSheetOpen] = useState(false)
  const [selectedSwapSeason, setSelectedSwapSeason] = useState<number | null>(activeTarget.episodeContext?.season ?? null)
  const [pendingEpisode, setPendingEpisode] = useState<Episode | null>(null)
  const episodeStreams = useStreams(
      activeTarget.mediaType,
      pendingEpisode?.id ?? "",
      Boolean(pendingEpisode),
  )
  const pendingTarget = pendingEpisode ? { ...activeTarget, videoId: pendingEpisode.id, episodeContext: pendingEpisode } : undefined
  const { pick: pendingPick } = useSourcePick(episodeStreams, pendingTarget)




  const { playbackState, updatePlaybackState, ...preferences } = usePlayerPreferences({ mediaType: activeTarget.mediaType, overrideMediaId })
  const audioChoice = useAudioChoice(activeStream, playbackState, autoSettings.language === 'any' ? null : autoSettings.language)

  const progress = useMutation({
    scope: { id: JSON.stringify([profileId, activeTarget.mediaType, activeTarget.mediaId, activeTarget.videoId]) },
    mutationFn: (payload: { position: number; duration?: number | null; target: PlaybackTarget; submittedAt: number; profileId: string | null }) => {
      // A queued write may outlive navigation or a profile switch. Never send
      // the old profile's progress using the newly selected profile's session.
      if (payload.profileId !== useAppStore.getState().activeProfileId) return Promise.reject(new Error('Playback profile changed'))
      return updateWatchProgress({
        media_type: payload.target.mediaType,
        media_id: payload.target.mediaId,
        video_id: payload.target.videoId,
        ignore_start_seconds: autoSettings.ignoreStartSeconds,
        finish_remaining_seconds: autoSettings.finishRemainingSeconds,
        position_seconds: Math.max(0, Math.floor(payload.position)),
        duration_seconds: payload.duration ? Math.floor(payload.duration) : null,
      })
    },
    onSuccess: (state, payload) => {
      if (payload.profileId !== useAppStore.getState().activeProfileId) return
      acknowledgePlaybackPosition(payload.target, payload.submittedAt, state)
      queryClient.setQueryData(queryKeys.watchData(state.media_type, state.media_id), (existing: { items?: WatchState[] } | undefined) => {
        if (!existing) {
          return { media_type: state.media_type, media_id: state.media_id, items: [state] }
        }
        const items = existing.items ?? []
        const index = items.findIndex((item) => (item.video_id ?? null) === state.video_id)
        return {
          ...existing,
          items: index >= 0 ? items.map((item, itemIndex) => (itemIndex === index ? state : item)) : [...items, state],
        }
      })
      queryClient.invalidateQueries({ queryKey: ['episodes', state.media_id] })
      queryClient.invalidateQueries({ queryKey: queryKeys.watchData(state.media_type, state.media_id) })
      queryClient.invalidateQueries({ queryKey: queryKeys.continueWatching(20) })
      queryClient.invalidateQueries({ queryKey: queryKeys.continueWatching(12) })
    },
  })

  useEffect(() => {
    progressMutateRef.current = progress.mutate
  }, [progress.mutate])

  const saveProgress = useCallback((position: number, duration: number) => {
    if (activeTarget.channel) return
    if (profileId !== useAppStore.getState().activeProfileId) return
    if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) {
      return
    }
    const submittedAt = savePlaybackPosition(activeTarget, position) ?? Date.now()
    lastSavedRef.current = position
    progressMutateRef.current?.({ position, duration: finiteDuration(duration), target: activeTarget, submittedAt, profileId })
  }, [activeTarget, profileId])

  const nextEpisode = nextReleasedEpisode(releaseCatalog.data?.items ?? activeTarget.seriesEpisodes ?? [], activeTarget.videoId)
  // The countdown is part of the wait, since the next episode starts when it ends.
  const willAsk = useCallback(() => shouldAsk(autoSettings, autoSettings.countdownSeconds), [autoSettings])
  const promptNextEpisode = useCallback(() => { if (nextEpisode) { setAskFirst(willAsk()); setUpNext(nextEpisode) } }, [nextEpisode, willAsk])
  const endedRef = useRef<(() => void) | null>(null)
  const onEnded = useCallback(() => endedRef.current?.(), [])
  const webPlayer = useMediabunnyPlayer({
    sourceIdentity: streamUrl,
    providerStream: activeStream,
    canvasRef,
    url: resume.ready ? proxiedStreamUrl : undefined,
    authToken: null,
    savedPosition: sourceResume && sourceResume.url === streamUrl ? sourceResume.position : resume.savedPosition,
    watched: sourceResume && sourceResume.url === streamUrl ? false : resume.watched,
    autoPlay: sourceResume && sourceResume.url === streamUrl ? sourceResume.playing : true,
    preferredAudioLanguage: audioChoice.language,
    selectedAudioTrackId: audioChoice.id,
    initialPlaybackSpeed: playbackState.playbackSpeed,
    onProgressCommit: saveProgress,
    onEnded,
    onTeardown: freezeFrame,
  })

  const desktopPlayer = useDesktopPlayer({ audioLanguage: audioChoice.language, providerStream: activeStream, videoRef, source: desktop && resume.ready ? streamUrl : undefined, hints: activeStream.behaviorHints, savedPosition: sourceResume && sourceResume.url === streamUrl ? sourceResume.position : resume.savedPosition, watched: sourceResume && sourceResume.url === streamUrl ? false : resume.watched, autoPlay: sourceResume && sourceResume.url === streamUrl ? sourceResume.playing : true, onProgressCommit: saveProgress, onEnded, onTeardown: freezeFrame })
  const player = desktop ? desktopPlayer : webPlayer
  const audio = useAudioTrack(audioChoice, player.state, activeStream, player.setAudioTrack)
  const addons = useQuery(addonsQuery())
  const subtitles = useSubtitles({
    target: activeTarget, stream: activeStream, state: player.state, ready: preferences.ready !== false, audio: audio.selected?.language ?? null,
    addons: addons.data, preferences: playbackState, onChange: updatePlaybackState, time: castConnected ? Number(castState.currentTime ?? 0) : player.state.currentTime,
  })
  const [trackPage, setTrackPage] = useState<TrackPage | null>(null)
  // One panel at a time.
  if (sourceSheetOpen && trackPage) setTrackPage(null)
  const failedSources = useRef(new Set<string>())
  const onSourceFailure = useCallback((failed: PlayableStream) => {
    if (!autoSettings.learnSourceReliability || !failed.url || failedSources.current.has(failed.url)) return
    failedSources.current.add(failed.url)
    recordResult(profileId, failed, false)
  }, [autoSettings.learnSourceReliability, profileId, recordResult])
  const switchSource = useCallback((next: PlayableStream, position: number, playing: boolean) => {
    if (!next.url || next.url === streamUrl || castConnected) return
    savePlaybackPosition(activeTarget, position)
    if (player.state.duration > 0) saveProgress(position, player.state.duration)
    setSourceResume({ url: next.url, position, playing })
    setActiveStream(next)
    setSourceSheetOpen(false)
    if (keepFamily) rememberFamily(profileId, activeTarget, next)
    onPlaybackChange?.(next, activeTarget)
  }, [streamUrl, castConnected, activeTarget, player.state.duration, saveProgress, setSourceSheetOpen, keepFamily, rememberFamily, profileId, onPlaybackChange])
  const episodeKey = `${profileId}:${activeTarget.mediaType}:${activeTarget.mediaId}:${activeTarget.videoId}`
  const canRecover = defaultsReady && !asking && autoSettings.autoRecover && !castConnected && resume.ready
  const alternativesReady = currentSources.isSuccess && (sourceCandidates.some(candidate => candidate.url && candidate.url !== streamUrl) || !currentSources.isFetching)
  const recovery = useSourceRecovery({
    episodeKey,
    source: activeStream, state: player.state, candidates: sourceCandidates,
    enabled: canRecover && alternativesReady && !sourceSheetOpen,
    attempts: autoSettings.recoveryAttempts, timeoutSeconds: autoSettings.startupTimeoutSeconds,
    savedPosition: resume.savedPosition, onSwitch: switchSource, onFailure: onSourceFailure,
  })
  // Opening ends at the first frame of an episode. Any later wait keeps the video on screen.
  const [shownEpisode, setShownEpisode] = useState<string | null>(null)
  if (player.state.hasFrame && player.state.sourceUrl === streamUrl && shownEpisode !== episodeKey) setShownEpisode(episodeKey)
  const local = Boolean(localFailure(player.state.error ?? ''))
  const recovering = player.state.status === 'error' && !local && canRecover && !recovery.exhausted && (alternativesReady || currentSources.isFetching)
  const failed = Boolean(player.state.error) && !recovering
  const opening = Boolean(streamUrl) && shownEpisode !== episodeKey && !failed && !castConnected
  if (failed && !needsSources) setNeedsSources(true)
  const tracksOpen = trackPage !== null && !sourceSheetOpen && !opening && !failed && !asking
  const waiting = !opening && !failed && (recovering || !player.state.hasFrame)
  const buffering = !waiting && !opening && !failed && !castConnected && Boolean(player.state.buffering)
  // A new source for the same video starts out with no length or position of its own.
  const [known, setKnown] = useState({ episodeKey, duration: 0 })
  if (player.state.duration > 0 && (known.episodeKey !== episodeKey || known.duration !== player.state.duration)) setKnown({ episodeKey, duration: player.state.duration })
  const { switching } = recovery
  const recoveryMessage = switching && !recovery.exhausted
    ? recoveryLine(switching.reason, streamAddon(addons.data, switching.from).name, streamAddon(addons.data, switching.to).name)
    : recovery.notice
  const openingPhase = !resume.ready ? 'position' : player.state.duration > 0 ? 'starting' : 'source'
  useLayoutEffect(() => {
    onOpeningChange({ active: opening, phase: openingPhase, message: recoveryMessage, stream: describedStream })
  }, [onOpeningChange, opening, openingPhase, recoveryMessage, describedStream])
  // A source replaced while still opening never waits here, so its first frame clears the copy too.
  useEffect(() => { if (!waiting) clearFrozenFrame() }, [waiting, player.state.hasFrame, episodeKey, clearFrozenFrame])
  const successfulSources = useRef(new Set<string>())
  const sourceProgress = useRef({ url: streamUrl, position: 0, elapsed: 0 })
  useEffect(() => {
    if (sourceProgress.current.url !== streamUrl) sourceProgress.current = { url: streamUrl, position: player.state.currentTime, elapsed: 0 }
    if (player.state.sourceUrl && player.state.sourceUrl !== streamUrl) return
    if (player.state.status === 'error' && !local) onSourceFailure(activeStream)
    if (player.state.status !== 'ready' || !player.state.playing || castConnected) return
    const delta = player.state.currentTime - sourceProgress.current.position
    sourceProgress.current.position = player.state.currentTime
    if (delta > 0 && delta <= 3) sourceProgress.current.elapsed += delta
    if (streamUrl && sourceProgress.current.elapsed >= 10 && !successfulSources.current.has(streamUrl)) {
      successfulSources.current.add(streamUrl)
      if (autoSettings.learnSourceReliability) recordResult(profileId, activeStream, true)
      if (keepFamily) rememberFamily(profileId, activeTarget, activeStream)
    }
  }, [streamUrl, player.state.status, player.state.playing, player.state.currentTime, player.state.sourceUrl, activeStream, activeTarget, castConnected, local, onSourceFailure, recordResult, profileId, autoSettings.learnSourceReliability, keepFamily, rememberFamily])
  const prefetchedNext = useRef<string | null>(null)
  useEffect(() => {
    if (!defaultsReady || !autoSettings.prefetchNext || !autoSettings.autoplayNext || !nextEpisode || castConnected || externalPreferences.data?.stream_action !== 'internal') return
    if (player.state.duration <= 0 || player.state.currentTime < Math.max(player.state.duration / 2, player.state.duration - Math.max(120, autoSettings.nextEpisodeLeadSeconds + autoSettings.countdownSeconds))) return
    if (shouldAsk(autoSettings, (player.state.duration - player.state.currentTime) / playbackState.playbackSpeed + autoSettings.countdownSeconds)) return
    const key = `${profileId}:${activeTarget.mediaType}:${nextEpisode.id}`
    if (prefetchedNext.current === key) return
    prefetchedNext.current = key
    void prefetchStreams(queryClient, activeTarget.mediaType, nextEpisode.id).catch(() => { /* The episode picker exposes discovery errors and retry. */ })
  }, [defaultsReady, autoSettings, nextEpisode, castConnected, externalPreferences.data, player.state.duration, player.state.currentTime, playbackState.playbackSpeed, queryClient, activeTarget.mediaType, profileId])
  const chooseQuality = (resolution: number | null) => {
    const next = eligibleSources.find(candidate => resolution === null || parseStreamMetadata(candidate).resolution.value === resolution)
    if (!next) return
    setQuality(resolution)
    switchSource(next, recovery.getPosition(), recovery.getPlaying())
  }
  const triggerNextEpisode = useEpisodeAutoplay({
    episodeKey: `${activeTarget.mediaType}:${activeTarget.mediaId}:${activeTarget.videoId}`,
    enabled: defaultsReady && autoSettings.autoplayNext && !!nextEpisode && !castConnected && externalPreferences.data?.stream_action === 'internal',
    playing: player.state.status === 'ready' && player.state.playing,
    currentTime: player.state.currentTime,
    duration: player.state.duration,
    leadSeconds: autoSettings.nextEpisodeLeadSeconds,
    waitForEnd: willAsk,
    onPrompt: promptNextEpisode,
  })
  useEffect(() => { endedRef.current = channel?.onEnded ?? triggerNextEpisode }, [channel, triggerNextEpisode])

  const [controlsVisible, setControlsVisible] = useState(true)
  const hideControlsTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const revealControls = useCallback(() => {
    setControlsVisible(true)
    if (hideControlsTimer.current) clearTimeout(hideControlsTimer.current)
    hideControlsTimer.current = setTimeout(() => setControlsVisible(false), 2800)
  }, [])
  useEffect(() => () => { if (hideControlsTimer.current) clearTimeout(hideControlsTimer.current) }, [])
  const checkpointSecond = Math.floor(player.state.currentTime)
  useEffect(() => {
    if (player.state.status === 'ready' && (!player.state.sourceUrl || player.state.sourceUrl === streamUrl)) savePlaybackPosition(activeTarget, checkpointSecond)
  }, [activeTarget, checkpointSecond, player.state.status, player.state.sourceUrl, streamUrl])
  const { setPlaybackSpeed, pause: pauseLocal } = player
  useEffect(() => { if (asking && player.state.playing) pauseLocal() }, [asking, player.state.playing, pauseLocal])
  useEffect(() => {
    setPlaybackSpeed(playbackState.playbackSpeed)
  }, [setPlaybackSpeed, playbackState.playbackSpeed])

  useEffect(() => {
    const receiverAppId = process.env.NEXT_PUBLIC_CHROMECAST_RECEIVER_APP_ID || 'CC1AD845'
    let alive = true
    castTransport
      .setOptions(receiverAppId)
      .then(() => {
        if (alive) {
          setCastReady(true)
          setCastUnavailableReason(null)
        }
      })
      .catch(() => {
        if (alive) {
          setCastReady(false)
          setCastUnavailableReason("Unable to initialize Chromecast")
        }
      })
    const onCastStateChanged = () => {
      const value = castTransport.getCastState()
      setCastConnected(value === window.cast?.framework?.CastState?.CONNECTED)
    }
    const onMessage = (message: unknown) => {
      if (!message || typeof message !== "object" || !("event" in message)) {
        return
      }
      const castMessage = message as { event: string; args?: unknown[] }
      if (castMessage.event === "propChanged" || castMessage.event === "propValue") {
        const [name, value] = castMessage.args ?? []
        if (typeof name === "string") {
          setCastState((current) => ({ ...current, [name]: value } as CastStateData))
        }
      }
    }
    castTransport.on("cast_state_changed", onCastStateChanged)
    castTransport.on("message", onMessage)
    onCastStateChanged()
    return () => {
      alive = false
      castTransport.off("cast_state_changed", onCastStateChanged)
      castTransport.off("message", onMessage)
    }
  }, [castTransport])

  const streamSubtitleList = subtitles.tracks, channelSubtitlesLoading = Boolean(channel) && subtitles.loading
  const selectedSubtitleId = subtitles.selected?.id ?? null
  useEffect(() => {
    // The next programme on a channel opens with the TV already connected. Without its subtitles it would be sent twice.
    if (!castConnected || !activeStream.url || channelSubtitlesLoading) {
      return
    }
    const tracks = streamSubtitleList.map((track) => ({
      id: track.id,
      lang: track.language,
      url: track.url,
    }))
    void castTransport.sendMessage({
      type: "command",
      commandName: "load",
      commandArgs: {
        stream: {
          url: activeStream.url,
          subtitles: tracks,
        },
        autoplay: true,
        time: castStartPosition.current,
      },
    }).then(() => {
      // Until now the TV was still talking about the programme before.
      if (activeTarget.channel) { setCastState({}); setCastUrl(activeStream.url) }
      pauseLocal()
    }).catch((error: unknown) => {
      setCastUnavailableReason(error instanceof Error ? error.message : "Unable to cast this stream")
      castTransport.endCurrentSession()
    })
    const propsToObserve = [
      "stream",
      "loaded",
      "paused",
      "time",
      "duration",
      "volume",
      "muted",
      "selectedSubtitlesTrackId",
    ]
    propsToObserve.forEach((propName) => {
      void castTransport.sendMessage({ type: "observeProp", propName })
    })
  }, [activeStream.url, activeTarget.channel, castConnected, castTransport, channelSubtitlesLoading, pauseLocal, streamSubtitleList])

  useEffect(() => {
    if (!castConnected) return
    void castTransport.sendMessage({
      type: "setProp",
      propName: "selectedSubtitlesTrackId",
      propValue: selectedSubtitleId,
    })
  }, [castConnected, castTransport, selectedSubtitleId])

  const changeEpisode = useCallback((nextStream: PlayableStream) => {
    if (!pendingEpisode) return
    const nextTarget = { ...activeTarget, videoId: pendingEpisode.id, seriesEpisodes: releaseCatalog.data?.items ?? activeTarget.seriesEpisodes, episodeContext: { season: pendingEpisode.season, episode: pendingEpisode.episode, title: pendingEpisode.title } }
    saveProgress(player.state.currentTime, player.state.duration)
    if (onPlaybackChange) onPlaybackChange(nextStream, nextTarget)
    else { setActiveTarget(nextTarget); setActiveStream(nextStream) }
    setPendingEpisode(null)
    setUpNext(null)
    setEpisodeSheetOpen(false)
  }, [pendingEpisode, activeTarget, releaseCatalog.data, saveProgress, player.state.currentTime, player.state.duration, onPlaybackChange, setPendingEpisode, setEpisodeSheetOpen])
  useEffect(() => {
    if (!pendingEpisode || !pendingPick || externalPreferences.data?.stream_action !== 'internal') return
    // Settling on a source moves the external player and its episode on together.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    changeEpisode(pendingPick.stream)
  }, [pendingEpisode, pendingPick, externalPreferences.data, changeEpisode])

  const onTogglePlay = useCallback(() => {
    setUpNext(null)
    if (castConnected) {
      const paused = !(castState.paused === true)
      void castTransport.sendMessage({ type: "setProp", propName: "paused", propValue: paused })
      return
    }
    player.toggle()
  }, [castConnected, castState.paused, castTransport, player])

  const onSeek = useCallback((seconds: number) => {
    setUpNext(null)
    if (castConnected) {
      void castTransport.sendMessage({ type: "setProp", propName: "time", propValue: seconds })
      return
    }
    player.seek(seconds, true)
  }, [castConnected, castTransport, player])

  const onVolume = useCallback((volume: number) => {
    if (castConnected) {
      void castTransport.sendMessage({ type: "setProp", propName: "volume", propValue: volume })
      return
    }
    player.setVolume(volume)
  }, [castConnected, castTransport, player])

  const onToggleMute = useCallback(() => {
    if (castConnected) {
      const muted = !(castState.muted === true)
      void castTransport.sendMessage({ type: "setProp", propName: "muted", propValue: muted })
      return
    }
    player.toggleMute()
  }, [castConnected, castState.muted, castTransport, player])

  const onChangeSpeed = useCallback((speed: number) => {
    if (castConnected) return
    updatePlaybackState({ playbackSpeed: speed })
    player.setPlaybackSpeed(speed)
  }, [castConnected, player, updatePlaybackState])

  const shownState: PlayerState = {
    ...player.state,
    error: failed ? player.state.error : null,
    duration: player.state.duration || (known.episodeKey === episodeKey && !player.state.live ? known.duration : 0),
    currentTime: player.state.currentTime || (player.state.status !== 'ready' && sourceResume && sourceResume.url === streamUrl ? sourceResume.position : 0),
  }
  const effectiveState: PlayerState = castConnected
    ? {
      ...player.state,
      currentTime: Number(castState.currentTime ?? player.state.currentTime),
      duration: Number(castState.duration ?? player.state.duration),
      muted: Boolean(castState.muted ?? player.state.muted),
      volume: Number(castState.volume ?? player.state.volume),
      playing:
          castState.paused === undefined
            ? player.state.playing
            : !(castState.paused as boolean),
    }
    : shownState

  useEffect(() => {
    if (effectiveState.status !== 'ready') {
      return
    }
    if (Math.abs(effectiveState.currentTime - lastSavedRef.current) >= 15) {
      saveProgress(effectiveState.currentTime, effectiveState.duration)
    }
  }, [effectiveState.currentTime, effectiveState.duration, effectiveState.status, saveProgress])

  usePlayerKeyboardShortcuts(
    {
      status: effectiveState.status,
      currentTime: effectiveState.currentTime,
      duration: effectiveState.duration,
      playbackSpeed: playbackState.playbackSpeed,
      volume: effectiveState.muted ? 0 : effectiveState.volume,
    },
    {
      onTogglePlay,
      onSeek,
      onToggleMute,
      onVolumeChange: onVolume,
      onChangeSpeed,
      onToggleFullscreen: () => { if (!opening) toggleFullscreen() },
    },
  )

  // A media key or the TV's own remote only shows up as a pause. So does the end, so the last stretch says nothing.
  const pausedElsewhere = (castConnected ? castUrl === streamUrl && castState.paused === true : Boolean(desktop) && player.state.status === 'ready' && !player.state.playing)
    && effectiveState.currentTime > 0 && effectiveState.currentTime < effectiveState.duration - Math.max(30, effectiveState.duration * .02)
  useEffect(() => {
    if (!pausedElsewhere) return
    noteInput()
    return noteInput
  }, [pausedElsewhere])

  const leave = () => { saveProgress(effectiveState.currentTime, effectiveState.duration); onBack() }
  const startNext = () => { setPendingEpisode(upNext); setUpNext(null); setEpisodeSheetOpen(true) }

  const retryFailed = () => {
    if (streamUrl) setSourceResume({ url: streamUrl, position: recovery.getPosition(), playing: true })
    if (!recovery.startOver()) player.retry()
  }

  if (!streamUrl) {
    return (
      <div className="min-h-dvh bg-black">
        <div className={cn(stateBlock, 'min-h-dvh bg-black px-6')}>
          <strong>This source can't play here</strong>
          <CopyStreamLink url={activeStream.url} />
          <p>Wadi can only play sources with a direct link to the video.</p>
          {stream.externalUrl ? (
            <Button size="sm" asChild>
              <a href={stream.externalUrl} target="_blank" rel="noreferrer">
                Open it elsewhere
              </a>
            </Button>
          ) : null}
          <Button variant="ghost" size="icon-lg" type="button" onClick={onBack} aria-label="Back">
            <ArrowLeft aria-hidden="true" />
          </Button>
        </div>
      </div>
    )
  }

  return (
    <TooltipProvider>
      <div className="min-h-dvh bg-black">
        <div
          className="dark player-viewport group/player relative grid h-dvh overflow-hidden bg-black text-white"
          data-panel-open={sourceSheetOpen || tracksOpen || undefined}
          onPointerMove={revealControls}
          onPointerDown={revealControls}
          onClick={(event) => {
            if (event.target === event.currentTarget || event.target === canvasRef.current || event.target === videoRef.current) {
              player.toggle()
            }
          }}
        >
          {desktop ? <video ref={videoRef} playsInline className="m-auto block h-dvh w-screen bg-black object-contain" aria-label={`Playing ${media.name}`} /> : <canvas
            ref={canvasRef}
            className={cn(
              'm-auto block h-dvh w-screen bg-black object-contain',
              !player.state.hasVideo && 'hidden',
            )}
            aria-label={`Playing ${media.name}`}
          />}

          <canvas ref={frozenRef} hidden data-frozen-frame aria-hidden="true" className="pointer-events-none absolute inset-0 size-full bg-black object-contain" />

          {!opening && !failed && !player.state.hasVideo && canControlPlayback(player.state) ? (
            <div className="absolute inset-0 grid place-content-center text-center"><strong>{media.name}</strong><p className="text-white/50">Audio playback</p></div>
          ) : null}

          {waiting || buffering ? (
            <div role="status" aria-label="Loading stream" className="player-waiting pointer-events-none absolute inset-0 z-[4] grid place-content-center justify-items-center gap-4 text-center">
              <LoaderCircle aria-hidden="true" className="size-9" />
              {recoveryMessage && !recovery.exhausted ? <p>{recoveryMessage}</p> : player.state.reconnecting ? <p>Connection lost. Reconnecting…</p> : null}
            </div>
          ) : null}

          {failed && !channel && !asking ? (
            <FailedScreen
              media={media}
              tried={recovery.failures.length && !local ? recovery.failures : [{ stream: describedStream, reason: player.state.error ?? '' }]}
              untried={eligibleSources.filter(candidate => candidate.url && candidate.url !== streamUrl && !recovery.failures.some(item => item.url === candidate.url)).slice(0, 3)}
              loadingSources={currentSources.isFetching}
              stopped={shownEpisode !== episodeKey ? null : player.state.live ? 'The channel stopped' : `Playback stopped at ${formatTimestamp(shownState.currentTime)}`}
              external={{ stream: activeStream, preferences: normalizePlaybackPreferences(externalPreferences.data) }}
              onEnableConversion={desktop && !conversionEnabled ? () => { setConversionEnabled(true); retryFailed() } : undefined}
              onRetry={retryFailed}
              onSelect={next => { setQuality(null); switchSource(next, recovery.getPosition(), true) }}
              onAllSources={() => setSourceSheetOpen(true)}
              onBack={leave}
            />
          ) : null}

          {opening || failed || asking ? null : <PlayerChrome
            streamLink={activeStream.url}
            onOpenSources={!castConnected ? () => setSourceSheetOpen(!sourceSheetOpen) : undefined}
            sourceLabel={pictureFacts(describedStream).resolution}
            sourcesOpen={sourceSheetOpen}
            skipSegment={introDbEnabled && effectiveState.status === 'ready' ? activeSegment(segments.data ?? [], effectiveState.currentTime, effectiveState.duration) : undefined}
            mediaName={media.name}
            state={effectiveState}
            // While casting, the TV plays the sound and the picture.
            warning={castConnected && codecProblem(effectiveState.warning ?? '') ? null : effectiveState.warning}
            wayOut={elsewhere && activeStream.url ? {
              label: elsewhere.external_player_preset === 'm3u' ? 'Download playlist' : `Open in ${externalPlayerName(elsewhere) ?? 'your player'}`,
              onClick: () => {
                if (player.state.playing) onTogglePlay()
                void openExternalPlayback(activeStream.url!, elsewhere, player.state.currentTime).catch(error => toast({ title: error instanceof Error ? error.message : 'Could not open that player.' }))
              },
            } : { label: 'Choose another source', onClick: () => setSourceSheetOpen(true) }}
            channelLine={channel?.line}
            episodeContext={activeTarget.episodeContext ?? null}
            hasEpisodeSwapper={Boolean(activeTarget.seriesEpisodes?.length)}
            forceVisible={controlsVisible || !player.state.playing || episodeSheetOpen || sourceSheetOpen || tracksOpen}
            onOpenEpisodeSwapper={() => { setUpNext(null); setEpisodeSheetOpen(true) }}
            onOpenTracks={() => { setSourceSheetOpen(false); setTrackPage(tracksOpen ? null : 'tracks') }}
            tracksOpen={tracksOpen}
            subtitleLabel={subtitles.selected ? languageName(subtitles.selected.language) : 'Off'}
            playbackSpeed={playbackState.playbackSpeed}
            onPlaybackSpeedChange={onChangeSpeed}
            castReady={!desktop && castReady}
            castConnected={castConnected}
            castUnavailableReason={desktop ? 'Use the web app to cast a directly supported source. Local conversion is available on this computer only.' : castUnavailableReason}
            onCastToggle={() => {
              if (castConnected) {
                castTransport.endCurrentSession(true)
              } else {
                castStartPosition.current = player.state.currentTime
                void castTransport.requestSession().catch((error: unknown) => setCastUnavailableReason(error instanceof Error ? error.message : "Unable to connect to the TV"))
              }
            }}
            onBack={leave}
            onTogglePlay={onTogglePlay}
            onSeek={onSeek}
            onVolumeChange={onVolume}
            onToggleMute={onToggleMute}
          />}

          <PlayerCaptions text={subtitles.text || (tracksOpen && trackPage === 'style' ? 'This is how subtitles look.' : '')} value={playbackState} />

          <TrackPanel page={tracksOpen ? trackPage : null} onPage={setTrackPage} subtitles={subtitles} preferences={playbackState} onChange={updatePlaybackState}
            audio={castConnected ? null : { ...audio, onSelect: track => { updatePlaybackState(audio.choose(track)); player.setAudioTrack(track.id) } }}
            onResetStyle={preferences.styled ? preferences.resetStyle : undefined}
            title={activeTarget.channel ? 'channel' : activeTarget.mediaType === 'series' ? 'show' : 'film'}
            onForget={preferences.customised || subtitles.chosen ? () => {
              subtitles.forget(); preferences.resetToDefaults()
              if (playbackState.preferredAudioLanguage) player.setAudioTrack(null)
            } : undefined} />

          <SourceDrawer open={sourceSheetOpen} onOpenChange={setSourceSheetOpen} target={activeTarget} sources={currentSources} ranked={rankedSources}
            playing={describedStream} status={failed ? "Didn't play" : opening ? 'Opening' : 'Playing now'} failures={recovery.failures}
            language={autoSettings.language !== 'any' ? autoSettings.language : normalizeLanguage(playbackState.preferredAudioLanguage ?? navigator.language).split('-')[0]}
            quality={quality} onQuality={chooseQuality}
            onSelect={next => { setQuality(null); switchSource(next, recovery.getPosition(), recovery.getPlaying()) }}
            onSmaller={next => { setQuality(parseStreamMetadata(next).resolution.value); switchSource(next, recovery.getPosition(), recovery.getPlaying()) }}
            onTryAnother={sourceCandidates.some(candidate => candidate.url !== streamUrl) ? () => { recovery.tryAnother() } : undefined}
            keepRelease={activeTarget.mediaType === 'series' && parseStreamMetadata(describedStream).bingeGroup.value ? keepFamily : null}
            onKeepRelease={keep => { setFamilyChoice(profileId, activeTarget, keep); if (keep) rememberFamily(profileId, activeTarget, activeStream) }} />
          {recovery.exhausted && !failed && !opening ? <div className="absolute inset-x-4 top-24 z-[6] rounded bg-black/80 p-3 text-sm" role="status">{recovery.notice}<Button className="ml-3" onClick={() => setSourceSheetOpen(true)}>Choose source</Button></div> : null}
          {upNext && autoSettings.autoplayNext && externalPreferences.data?.stream_action === 'internal' ? asking ? <StillWatching next={`Next: S${upNext.season} E${upNext.episode}, ${upNext.title}`} back="Back to the show" onKeep={startNext} onBack={leave} /> : <NextEpisodePrompt key={upNext.id} sourcesOpen={sourceSheetOpen || tracksOpen} episode={upNext} seconds={autoSettings.countdownSeconds} paused={autoSettings.nextEpisodeLeadSeconds > 0 && player.state.currentTime < player.state.duration - 2 && (!player.state.playing || player.state.status !== 'ready')} onCancel={() => setUpNext(null)} onContinue={() => { if (shouldAsk(autoSettings)) setAskFirst(true); else startNext() }} /> : null}
          {channel?.render({ state: castConnected && castUrl !== activeStream.url ? { ...player.state, duration: 0 } : effectiveState, seek: onSeek, controlsVisible: controlsVisible || !player.state.playing, failed: failed || recovery.exhausted, casting: castConnected })}
          <Dialog open={episodeSheetOpen} onOpenChange={open => { setEpisodeSheetOpen(open); if (!open) setPendingEpisode(null) }}>
            <DialogContent
              showCloseButton
              className="dark player-sheet top-0 right-0 left-auto h-dvh max-h-none w-[min(430px,100vw)] translate-x-0 translate-y-0 content-start overflow-y-auto rounded-none p-0 data-open:slide-in-from-right-full data-closed:slide-out-to-right-full data-open:zoom-in-100 data-closed:zoom-out-100"
            >
              <DialogTitle className="pr-12">Episodes</DialogTitle>
              <EpisodeSwapper
                episodes={releaseCatalog.data?.items ?? activeTarget.seriesEpisodes ?? []}
                selectedEpisodeId={activeTarget.videoId}
                selectedSeason={selectedSwapSeason}
                onSeasonChange={season => { setSelectedSwapSeason(season); saveLastSeason(useAppStore.getState().activeProfileId, activeTarget.mediaId, season) }}
                onSelectEpisode={episode => { setUpNext(null); setPendingEpisode(episode) }}
              />
              {pendingEpisode ? <div className="grid gap-3">
                <p className="text-sm">{episodeStreams.isSearching || pendingPick ? 'Finding' : 'Choose'} a source for {pendingEpisode.title}</p>
                <SourceList sources={episodeStreams} target={pendingTarget} onPlay={changeEpisode} />
              </div> : null}
            </DialogContent>
          </Dialog>

          <span className="absolute size-px overflow-hidden whitespace-nowrap [clip:rect(0,0,0,0)]" aria-live="polite">

            {effectiveState.status === 'ready' ? `Playing ${media.name}, ${formatDuration(effectiveState.duration)}` : null}
          </span>
        </div>
      </div>
    </TooltipProvider>
  )
}

export function PlayerChrome({
  streamLink,
  skipSegment,
  mediaName,
  state,
  warning,
  wayOut,
  channelLine,
  episodeContext,
  hasEpisodeSwapper,
  forceVisible,
  onOpenEpisodeSwapper,
  playbackSpeed,
  onPlaybackSpeedChange,
  castReady,
  castConnected,
  castUnavailableReason,
  onCastToggle,
  onBack,
  onTogglePlay,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onOpenTracks,
  tracksOpen,
  subtitleLabel,
  onOpenSources,
  sourceLabel,
  sourcesOpen,
}: {
  onOpenSources?: () => void
  /** The resolution that is playing, when it is known. */
  sourceLabel?: string | null
  sourcesOpen?: boolean
  skipSegment?: SkipSegment
  mediaName: string
  state: PlayerState
  warning: string | null
  /** What to do about a format that can't be played here. */
  wayOut?: { label: string; onClick: () => void }
  /** A channel's own second line, on a phone. */
  channelLine?: string
  episodeContext: PlaybackTarget["episodeContext"]
  hasEpisodeSwapper: boolean
  forceVisible: boolean
  onOpenEpisodeSwapper: () => void
  streamLink?: string | null
  playbackSpeed: number
  onPlaybackSpeedChange: (value: number) => void
  castReady: boolean
  castConnected: boolean
  castUnavailableReason: string | null
  onCastToggle: () => void
  onBack: () => void
  onTogglePlay: () => void
  onSeek: (seconds: number) => void
  onVolumeChange: (volume: number) => void
  onToggleMute: () => void
  onOpenTracks: () => void
  tracksOpen?: boolean
  /** The subtitles that are on, such as "English" or "Off". */
  subtitleLabel: string
}) {
  const phone = useIsPhone()
  const skipPrompt = useSkipPrompt(skipSegment)
  const disabled = !canControlPlayback(state)
  const actualVolume = state.muted ? 0 : state.volume
  const VolumeIcon = state.muted || state.volume === 0 ? VolumeX : state.volume < 0.5 ? Volume1 : Volume2
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false)
  const controlsPinnedOpen = state.status === 'loading' || state.status === 'idle' || forceVisible || speedMenuOpen

  return (
    <>
      {skipPrompt.visible && skipSegment ? <div role="group" aria-label="Skip segment" className="absolute bottom-40 right-4 z-[6] flex gap-2 sm:right-6">
        <Button className="bg-white text-black hover:bg-white/90" onClick={() => { skipPrompt.dismiss(); onSeek(skipSegment.end) }}>{skipLabels[skipSegment.type]}</Button>
        <Button variant="secondary" className="bg-black/70 text-white hover:bg-black/90" onClick={skipPrompt.dismiss}>Dismiss</Button>
      </div> : null}
    <div
      data-visible={controlsPinnedOpen}
      className={cn(
        "player-chrome pointer-events-none absolute inset-x-0 top-0 bottom-0 z-[5] flex translate-y-1 flex-col justify-between opacity-0 transition-[opacity,transform] duration-200",
        controlsPinnedOpen ? "translate-y-0 opacity-100" : "[&_*]:!pointer-events-none",
      )}
    >
      <div className="player-top-controls pointer-events-auto flex items-start justify-between gap-3 p-4 sm:p-6">
        <div className="flex min-w-0 flex-1 items-center gap-3">
            <Button
              variant="ghost"
              size="icon-lg"
              className="size-11 rounded-full border-0 bg-black/55 text-white hover:bg-white/15 hover:text-white dark:hover:bg-white/15 focus-visible:bg-white/15 focus-visible:text-white focus-visible:ring-white/30 [&_svg]:size-[22px]"
              type="button"
              onClick={onBack}
              aria-label="Back"
            >
              <ArrowLeft aria-hidden="true" />
            </Button>
          <button type="button" className="player-episode flex min-w-0 items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-white/10" onClick={hasEpisodeSwapper ? onOpenEpisodeSwapper : undefined} disabled={!hasEpisodeSwapper} aria-label={hasEpisodeSwapper ? 'Choose episode' : undefined}>
            <div className="grid min-w-0 gap-0.5"><span className="truncate text-sm font-medium max-sm:text-base">{mediaName}</span>{phone && channelLine ? <span className="truncate text-xs text-white/65">{channelLine}</span> : episodeContext ? <span className="truncate text-xs text-white/65">{formatEpisodeBadge(episodeContext.season, episodeContext.episode)} · {episodeContext.title}</span> : null}</div>
          </button>
        </div>

        {warning ? <div className="player-problem flex items-center justify-between gap-3 rounded-xl bg-[#1c1e22]/90 px-3 text-[13px] leading-snug text-white/90">
          <p role="status" className="min-w-0 py-2.5">{codecProblem(warning) ?? warning}</p>
          {wayOut && codecProblem(warning) ? <button type="button" onClick={wayOut.onClick} className="min-h-11 shrink-0 rounded-md font-semibold text-primary focus-visible:outline-2 focus-visible:outline-white">{wayOut.label}</button> : null}
        </div> : null}
      </div>

      <div ref={reportHeight} className="player-bottom-controls pointer-events-auto grid gap-1 px-4 pb-4 sm:px-6 sm:pb-6">
        <ProgressScrubber
          label={`Seek ${mediaName}`}
          value={state.currentTime}
          max={state.duration}
          disabled={disabled || state.duration <= 0}
          onChange={onSeek}
        />

        <div className="player-toolbar @container grid gap-1 px-1 py-1 max-[340px]:px-0 [@media(max-height:500px)]:px-0">
          <div className="flex min-h-11 items-center gap-2 @max-[760px]:grid @max-[760px]:grid-cols-[auto_1fr_auto]">
          <TooltipButton label={state.playing ? 'Pause' : 'Play'}>
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full text-white hover:bg-white/14 focus-visible:ring-white/30"
              type="button"
              onClick={onTogglePlay}
              disabled={disabled}
              aria-label={state.playing ? 'Pause' : 'Play'}
            >
              {state.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
            </Button>
          </TooltipButton>

          <span className="min-w-[104px] whitespace-nowrap text-sm font-medium tabular-nums text-white/86 @max-[760px]:min-w-0">
            {state.live ? 'Live' : `${formatTimestamp(state.currentTime)}${state.duration > 0 ? ` / ${formatTimestamp(state.duration)}` : ''}`}
          </span>

          <div className="flex items-center gap-2 @max-[760px]:col-start-3 @max-[760px]:row-start-1">
            <TooltipButton label={state.muted ? 'Unmute' : 'Mute'}>
              <Button
                variant="ghost"
                size="icon-sm"
                className="rounded-full text-white hover:bg-white/14 focus-visible:ring-white/30"
                type="button"
                onClick={onToggleMute}
                disabled={disabled || !state.hasAudio}
                aria-label={state.muted ? 'Unmute' : 'Mute'}
              >
                <VolumeIcon aria-hidden="true" />
              </Button>
            </TooltipButton>
            <ProgressScrubber
              label="Volume"
              value={actualVolume}
              max={1}
              disabled={disabled || !state.hasAudio}
              compact
              onChange={onVolumeChange}
            />
          </div>

            <div className="ml-auto flex items-center gap-1 @max-[760px]:col-span-3 @max-[760px]:col-start-1 @max-[760px]:row-start-2 @max-[760px]:w-full @max-[760px]:justify-between @max-[760px]:gap-0 @max-[320px]:flex-wrap @max-[320px]:justify-start">
              {!castConnected ? <SpeedMenu speed={playbackSpeed} onChange={onPlaybackSpeedChange} open={speedMenuOpen} onOpenChange={setSpeedMenuOpen} /> : null}
              <TooltipButton label={castUnavailableReason ?? (castConnected ? "Stop casting" : "Cast")}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className={cn(
                    "rounded-full text-white hover:bg-white/14 focus-visible:ring-white/30",
                    !castReady && "opacity-50",
                  )}
                  type="button"
                  onClick={onCastToggle}
                  disabled={!castReady}
                  aria-label={castConnected ? "Stop casting" : "Cast"}
                >
                  <Cast aria-hidden="true" />
                </Button>
              </TooltipButton>
              <TooltipButton label="Audio & subtitles">
                <Button variant="ghost" size="sm" type="button" onClick={onOpenTracks} aria-label={`Audio & subtitles, subtitles ${subtitleLabel === 'Off' ? 'off' : `in ${subtitleLabel}`}`} aria-haspopup="dialog" aria-expanded={Boolean(tracksOpen)}
                  className="h-8 rounded-full text-white hover:bg-white/14 focus-visible:ring-white/30 aria-expanded:text-primary">
                  <Captions aria-hidden="true" className="size-4" /><span className="max-w-[110px] truncate text-[11px] @max-[760px]:hidden">{subtitleLabel}</span>
                </Button>
              </TooltipButton>
              {onOpenSources ? <TooltipButton label="Sources">
                <Button variant="ghost" size="sm" type="button" onClick={onOpenSources} aria-label="Sources" aria-haspopup="dialog" aria-expanded={Boolean(sourcesOpen)}
                  className="h-8 rounded-full text-white hover:bg-white/14 focus-visible:ring-white/30 aria-expanded:text-primary">
                  <Layers aria-hidden="true" className="size-4" />{sourceLabel ? <span className="text-[11px] @max-[760px]:hidden">{sourceLabel}</span> : null}
                </Button>
              </TooltipButton> : null}
              <CopyStreamLink url={streamLink} />
              <TooltipButton label="Fullscreen">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="rounded-full text-white hover:bg-white/14 focus-visible:ring-white/30"
                  type="button"
                  onClick={toggleFullscreen}
                  aria-label="Fullscreen"
                >
                  <Maximize aria-hidden="true" />
                </Button>
              </TooltipButton>
            </div>
          </div>
        </div>
      </div>
    </div>
    </>
  )
}

/** The controls take one to three rows, so what sits above them asks how tall they are. */
function reportHeight(controls: HTMLDivElement | null) {
  const viewport = controls?.closest<HTMLElement>('.player-viewport')
  if (!controls || !viewport) return
  const size = new ResizeObserver(() => viewport.style.setProperty('--player-controls-room', `${controls.offsetHeight}px`))
  // Their padding counts too: Safari's bars and turning a phone change that on its own.
  size.observe(controls, { box: 'border-box' })
  return () => size.disconnect()
}

function EpisodeSwapper({
  episodes,
  selectedSeason,
  selectedEpisodeId,
  onSeasonChange,
  onSelectEpisode,
}: {
  episodes: Episode[]
  selectedSeason: number | null
  selectedEpisodeId: string | null
  onSeasonChange: (season: number | null) => void
  onSelectEpisode: (episode: Episode) => void
}) {
  const seasons = useMemo(
    () => Array.from(new Set(episodes.map((episode) => episode.season))),
    [episodes],
  )
  const activeSeason = selectedSeason ?? seasons[0] ?? null
  const activeSeasonIndex = seasons.findIndex((season) => season === activeSeason)
  const hasPreviousSeason = activeSeasonIndex > 0
  const hasNextSeason = activeSeasonIndex >= 0 && activeSeasonIndex < seasons.length - 1
  const visible = useMemo(
    () => episodes.filter((episode) => episode.season === activeSeason),
    [activeSeason, episodes],
  )

  return (
    <div className="grid min-h-0 gap-4">
      <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Previous season"
          disabled={!hasPreviousSeason}
          onClick={() => {
            if (!hasPreviousSeason) {
              return
            }
            onSeasonChange(seasons[activeSeasonIndex - 1] ?? null)
          }}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <Select
          value={activeSeason === null ? "__none" : String(activeSeason)}
          onValueChange={(value) => onSeasonChange(value === "__none" ? null : Number(value))}
        >
          <SelectTrigger className="w-full" aria-label="Season">
            <SelectValue placeholder="Season" />
          </SelectTrigger>
          <SelectContent className="dark">
            {seasons.map((season) => (
              <SelectItem key={String(season)} value={season === null ? "__none" : String(season)}>
                {season === null ? "Extras" : season === 0 ? "Special" : `Season ${season}`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Next season"
          disabled={!hasNextSeason}
          onClick={() => {
            if (!hasNextSeason) {
              return
            }
            onSeasonChange(seasons[activeSeasonIndex + 1] ?? null)
          }}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
      <div className="grid max-h-[calc(100dvh-170px)] gap-2 overflow-y-auto pr-1 [scrollbar-width:thin]">
        {visible.map((episode) => (
          <EpisodeSwapperItem
            key={episode.id}
            episode={episode}
            active={selectedEpisodeId === episode.id}
            onSelectEpisode={onSelectEpisode}
          />
        ))}
      </div>
    </div>
  )
}

function EpisodeSwapperItem({
  episode,
  active,
  onSelectEpisode,
}: {
  episode: Episode
  active: boolean
  onSelectEpisode: (episode: Episode) => void
}) {

  return (
    <div
      className={cn(
        "rounded-lg border border-border bg-card/70",
        active && "border-primary/45 bg-card",
      )}
    >
      <button
        className="grid w-full min-w-0 cursor-pointer grid-cols-[96px_1fr] gap-3 text-left"
        type="button"
        onClick={() => onSelectEpisode(episode)}
      >
        <Artwork src={episode.thumbnail} className="h-16 w-24 rounded-l-lg" />
        <div className="min-w-0 px-4 py-2.5">
          <strong className="block overflow-hidden text-ellipsis whitespace-nowrap">
            {episode.title}
          </strong>
          <span className="block text-[0.8rem] text-muted-foreground">
            {formatEpisodeBadge(episode.season, episode.episode)}{formatEpisodeReleaseDate(episode.released) ? ` · ${formatEpisodeReleaseDate(episode.released)}` : ""}
          </span>
        </div>
      </button>
    </div>
  )
}

function formatEpisodeBadge(season: number | null, episode: number | null) {
  const seasonLabel = season === null ? "EX" : `S${String(Math.max(season, 0)).padStart(2, "0")}`
  const episodeLabel = episode === null ? "E--" : `E${String(Math.max(episode, 0)).padStart(2, "0")}`
  return `${seasonLabel}${episodeLabel}`
}


const toggleFullscreen = () => void toggleAppFullscreen().catch(() => { /* This browser has no fullscreen for pages. */ })

function finiteDuration(duration: number) {
  return Number.isFinite(duration) && duration > 0 ? duration : null
}

function formatDuration(duration: number) {
  if (!Number.isFinite(duration)) {
    return 'Unknown duration'
  }

  const minutes = Math.round(duration / 60)
  return `${minutes} min`
}
