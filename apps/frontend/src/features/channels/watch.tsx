import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Info, Layers, Radio, RotateCcw, Tv } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { playbackPreferencesQuery } from '@/api/queries'
import type { AddonRecord } from '@/api/types'
import { Artwork } from '@/components/artwork'
import { ErrorState } from '@/components/status'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogTitle, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { streamAddon } from '@/features/media/detail/addon-name'
import { sourceFacts, tellApart } from '@/features/media/detail/source-facts'
import { SourceList, SourcesHeading } from '@/features/media/detail/source-list'
import { useIsPhone } from '@/hooks/use-media-query'
import { ChannelPlaybackContext, type ChannelPlayer } from '@/features/media/detail/player/channel-playback'
import { failureDetail, localFailure } from '@/features/media/detail/provider-status'
import { shouldAsk } from '@/features/media/detail/player/still-watching'
import { StillWatching } from '@/features/media/detail/player/still-watching-screen'
import type { PlayableStream } from '@/features/media/detail/types'
import { normalizePlaybackPreferences } from '@/features/media/detail/stream-playback'
import { useSourcePick } from '@/features/media/detail/use-source-pick'
import { useStreams } from '@/features/media/detail/use-streams'
import { usePlayerFullscreen } from '@/lib/keyboard'
import { buttons } from '@/features/controller/buttons'
import { cn } from '@/lib/utils'
import { storedPlayback } from '@/store/playback-settings'
import { usePlaybackDefaults } from '@/store/use-playback-defaults'

import { clockTime, joinAt, lineup, moveOn, noSource, onNow, programmeLine, toMedia, toTarget, useGuide, useNow, type Channel, type OpenMedia, type Programme } from './channels'
import { useSafeProgramme } from './use-safe-programme'
import { ExternalChannel } from './external-channel'
import { forgetAsk, forgetRemembered, isReturning, readRemembered, takeAsk, type Showing } from './opened-channel'
import { useChannelSurfing } from './use-channel-surfing'
import { useProgrammeReports } from './use-programme-reports'

const MediaPlayerPage = lazy(() => import('@/features/media/detail/player').then(module => ({ default: module.MediaPlayerPage })))
/** A channel draws its own opening screen. */
const ignoreOpening = () => {}
const unixTime = () => Date.now() / 1000
/** One attempt at one programme. `live` joins it where the channel is; otherwise it plays from the beginning. `over` means it has ended and the viewer is being asked before anything else starts. */
type Tuned = Showing & { attempt: number; over?: boolean }

type Tried = ChannelPlayer['failures']
type Props = { id: string; startOver: boolean; onTuned: (id: string) => void; onBack: () => void; onOpenMedia: OpenMedia }

/** Plays a channel in Wadi, or gives it a screen of its own when videos play in another app. */
export function WatchPage({ onHome, ...props }: Props & { onHome: () => void }) {
  const { guide, failed, refresh } = useGuide()
  const saved = useQuery(playbackPreferencesQuery)
  // Settled once, so a change made on another device doesn't stop what is playing. Neither does an answer that comes after a failure.
  const [preferences, setPreferences] = useState(() => { const known = saved.data ?? storedPlayback(); return known && normalizePlaybackPreferences(known) })
  if (!preferences && !saved.isPending) setPreferences(normalizePlaybackPreferences(saved.data))
  const [asked, setAsked] = useState(() => takeAsk(props.id))
  useEffect(() => {
    forgetAsk()
    // Whoever looks away before any of this has loaded has not asked for another app to open later.
    const onHide = () => { if (document.hidden) setAsked(false) }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [])
  /** Chosen on that screen: this programme plays in Wadi after all. */
  const [here, setHere] = useState<Showing | null>(null)
  // Wadi came here by itself after a cold start, but somebody else is watching now, the channel has been deleted, or it would start playing here. Undefined until that is known.
  const [gone, setGone] = useState(() => isReturning() ? readRemembered() ? undefined : true : false)
  if (gone === undefined && guide && preferences) setGone(preferences.stream_action === 'internal' || !guide.channels.some(channel => channel.id === props.id))
  useEffect(() => { if (gone) onHome() }, [gone, onHome])
  if (gone) return null
  if (failed && !guide) return <div className="grid min-h-dvh content-center gap-4 p-6"><ErrorState title="Couldn’t load channels" onRetry={refresh} /><Button variant="secondary" className="justify-self-start" onClick={props.onBack}>Back to the guide</Button></div>
  if (!preferences) return <Screen><Cover title="Opening the guide…" onBack={props.onBack} /></Screen>
  if (!here && preferences.stream_action !== 'internal') return <ExternalChannel {...props} asked={asked} preferences={preferences} onPlayHere={showing => { forgetRemembered(); setHere(showing) }} />
  return <PlayedHere {...props} first={here} />
}

function PlayedHere({ id, startOver, first, onTuned, onBack, onOpenMedia }: Props & { first: Showing | null }) {
  usePlayerFullscreen()
  const client = useQueryClient()
  const { guide, refresh } = useGuide()
  const { settings } = usePlaybackDefaults()
  const channels = useMemo(() => (guide?.channels ?? []).filter(channel => channel.items.length), [guide])
  const [tuned, setTuned] = useState<Tuned | null>(first && { ...first, attempt: 1 })
  const tune = useCallback((channelId: string, live = true) => {
    const channel = channels.find(entry => entry.id === channelId), item = channel && onNow(channel, unixTime())
    if (item) setTuned(current => ({ channel: channelId, item, live, attempt: (current?.attempt ?? 0) + 1 }))
  }, [channels])
  // Opening the page is a deliberate choice, so the first channel starts straight away.
  if (!tuned && channels.some(channel => channel.id === id && onNow(channel, unixTime()))) tune(id, !startOver)
  const surfing = useChannelSurfing(channels, tuned?.channel ?? id, channelId => { tune(channelId); onTuned(channelId) })
  const channel = channels.find(entry => entry.id === tuned?.channel)

  const showing = useRef<number>(undefined), attempt = tuned?.attempt
  useLayoutEffect(() => { showing.current = attempt; return () => { showing.current = undefined } }, [attempt])
  const next = useCallback(async (finished: boolean) => {
    if (!tuned) return
    // It only moves on once the programme is over, so the server has to hear about it first.
    const current = channel?.mode === 'waits' ? await moveOn(client, channel, tuned.item) : channel
    const items = current ? lineup(current, unixTime()) : []
    if (items.length < 4) refresh()
    // The viewer may have changed channel, or left, while the server was answering.
    if (showing.current !== tuned.attempt) return
    const change = (to: Partial<Tuned>) => setTuned(now => now?.attempt === tuned.attempt ? { ...now, ...to } : now)
    const following = channel?.mode === 'waits' ? items[0] : items.find(item => item.id > tuned.item.id)
    if (following && finished && shouldAsk(settings)) change({ over: true })
    else if (following) change({ item: following, live: false, attempt: tuned.attempt + 1 })
    else if (finished) onBack()
  }, [channel, client, onBack, refresh, settings, tuned])

  const shared = { channels, surfing, onBack, onDetails: () => tuned && onOpenMedia(toMedia(tuned.item.media), tuned.item.video), onNext: next, onRetry: () => tuned && setTuned({ ...tuned, attempt: tuned.attempt + 1 }), onLive: () => tuned && tune(tuned.channel) }
  if (!tuned || !channel) return <Screen>
    <Cover title={guide ? 'Nothing on this channel yet' : 'Opening the guide…'} onBack={onBack} />
    {guide ? <ChannelList {...shared} open /> : null}
  </Screen>
  // The player is gone by now, so nothing plays and no source is looked for.
  if (tuned.over) return <Screen><StillThere channel={channel} finished={tuned.item} onBack={onBack} onKeep={item => setTuned({ ...tuned, item, live: true, attempt: tuned.attempt + 1, over: false })} /></Screen>
  return <TunedProgramme key={tuned.attempt} tuned={tuned} channel={channel} {...shared} />
}

/** A channel that keeps going has moved on by the time of an answer. One that waits has not, so its next programme starts from the beginning. */
function StillThere({ channel, finished, onKeep, onBack }: { channel: Channel; finished: Programme; onKeep: (item: Programme) => void; onBack: () => void }) {
  const following = (at: number) => {
    const items = lineup(channel, at)
    // With one programme on it, a channel that waits plays that again.
    return channel.mode === 'waits' ? items.find(entry => entry.id !== finished.id) ?? items[0] : items.find(entry => entry.id > finished.id && entry.end > at)
  }
  const now = useNow(), item = following(now)
  const keep = () => { const chosen = following(unixTime()); if (chosen) onKeep(chosen); else onBack() }
  return <StillWatching next={item ? `${channel.mode === 'going' && item.start <= now ? 'On now' : 'Next'}: ${[item.media.name, item.label].filter(Boolean).join(', ')}` : 'Nothing else is on this channel yet.'} back="Back to the guide" onKeep={keep} onBack={onBack} />
}

type Shared = {
  channels: Channel[]; surfing: ReturnType<typeof useChannelSurfing>
  onBack: () => void; onNext: (finished: boolean) => Promise<void>; onRetry: () => void; onLive: () => void; onDetails: () => void
}

function TunedProgramme({ tuned, channel, ...shared }: Shared & { tuned: Tuned; channel: Channel }) {
  const { item } = tuned
  const { safe } = useSafeProgramme(), target = useMemo(() => toTarget(safe(item)), [item, safe]), line = programmeLine(safe(item))
  const { settings, ready } = usePlaybackDefaults()
  const streams = useStreams(target.mediaType, target.videoId ?? target.mediaId, ready)
  const { pick } = useSourcePick(streams, target)
  const [sourcesOpen, setSourcesOpen] = useState(false)
  // Where to join is decided when a source is ready, not when the search for one began.
  const [playing, setPlaying] = useState<{ stream: PlayableStream; startAt: number } | null>(null)
  // Not while the viewer is choosing one: the list would close, or follow them into the player.
  if (!playing && pick && !sourcesOpen) setPlaying({ stream: pick.stream, startAt: joinAt(channel, item, tuned.live) })
  const searched = ready && !streams.isFetching && (streams.isSuccess || streams.isError)

  const { send, finish, markWatched } = useProgrammeReports(channel, item)
  const { onNext } = shared
  // Going on after a notice would run through the whole channel, asking every programme's provider for a stream.
  const notice = useRef<Tried | null>(null)
  /** What was tried, once it ended in a notice. */
  const [unavailable, setUnavailable] = useState<Tried | null>(null)
  const onNotice = useCallback((tried: Tried | null) => { notice.current = tried }, [])
  const goOn = useCallback(async () => {
    if (notice.current) setUnavailable(notice.current)
    else if (await finish()) await onNext(true)
  }, [finish, onNext])

  const phone = useIsPhone(), addons = streams.addons.map(entry => entry.addon)
  const choose = (stream: PlayableStream) => {
    const place = joinAt(channel, item, tuned.live)
    notice.current = null
    setSourcesOpen(false); setUnavailable(null)
    // Its time may have run out on this screen. Joining at the end would only skip what they chose.
    setPlaying({ stream, startAt: channel.mode === 'going' && place >= item.end - item.start ? 0 : place })
  }
  const failed = unavailable || searched && !pick
  if (!playing || unavailable) return <Screen surfing={shared.surfing} rests={!failed}>
    {failed ? <Failure tuned={tuned} channel={channel} addons={addons} tried={unavailable ?? []} nothing={noSource(streams, item)} onSources={unavailable || streams.data.length ? () => setSourcesOpen(true) : undefined} {...shared} /> : <Cover channel={channel} title={item.media.name} detail={line} note="Tuning in…" onBack={shared.onBack} />}
    <ChannelList {...shared} open={shared.surfing.listOpen} />
    <Dialog open={sourcesOpen} onOpenChange={setSourcesOpen}>
      <ReturnFocusDialogContent sheet={phone} className="dark content-start sm:max-w-lg">
        <DialogTitle className="pr-8"><SourcesHeading sources={streams}>Sources</SourcesHeading></DialogTitle>
        <DialogDescription className="sr-only">The one you choose plays on this channel.</DialogDescription>
        <SourceList sources={streams} target={target} onPlay={choose} />
      </ReturnFocusDialogContent>
    </Dialog>
  </Screen>
  const playback = {
    startAt: playing.startAt, line: [`${channel.number} ${channel.name}`, item.video && item.label].filter(Boolean).join(', '), onEnded: () => void goOn(), buttons: shared.surfing.buttons,
    render: (player: ChannelPlayer) => <Overlay player={player} tuned={tuned} channel={channel} startAt={playing.startAt} finishRemaining={settings.finishRemainingSeconds} send={send} onNotice={onNotice} onWatched={markWatched} onOver={goOn} addons={addons} {...shared} />,
  }
  return <ChannelPlaybackContext value={playback}>
    <Suspense fallback={<Screen><Cover channel={channel} title={item.media.name} detail={line} note="Tuning in…" onBack={shared.onBack} /></Screen>}>
      <MediaPlayerPage sourcesOpen={sourcesOpen} onSourcesOpenChange={setSourcesOpen} onOpeningChange={ignoreOpening} media={toMedia(item.media)} stream={playing.stream} target={target} onBack={shared.onBack} />
    </Suspense>
  </ChannelPlaybackContext>
}

function Overlay({ player, addons, tuned, channel, startAt, finishRemaining, send, onNotice, onWatched, onOver, ...shared }: Shared & {
  player: ChannelPlayer; addons: AddonRecord[]; tuned: Tuned; channel: Channel; startAt: number; finishRemaining: number
  send: (body: { position: number; duration?: number }) => void; onNotice: (tried: Tried | null) => void; onWatched: () => void; onOver: () => void
}) {
  const now = useNow(5)
  const { state, seek, controlsVisible, failed, stream, failures } = player
  const { item } = tuned, { safe, picture } = useSafeProgramme()
  const { currentTime: position, duration } = state, ready = state.status === 'ready' && duration > 0
  // A few minutes in place of a whole programme is a provider saying it has nothing yet. It says nothing about the programme.
  const notice = ready && duration < 300 && duration < (item.end - item.start) / 4

  // The real length is known now. It corrects the timetable, and shows when the programme had already ended.
  const measured = useRef(false)
  useEffect(() => {
    if (!ready) return
    onNotice(notice ? [...failures.filter(item => item.stream.url !== stream.url), { stream, reason: 'provider notice' }] : null)
    if (measured.current) return
    if (!notice) { measured.current = true; send({ position: Math.min(startAt, duration), duration }) }
    if (startAt >= duration - 3) onOver()
  }, [duration, failures, notice, onNotice, onOver, ready, send, startAt, stream])

  // Once it has been on screen, a change of source keeps the picture.
  const [begun, setBegun] = useState(false)
  if (ready && !begun) setBegun(true)

  // Only a waiting channel remembers a place, and it is the channel's place, not the title's.
  const latest = useRef(0), saved = useRef(startAt)
  useEffect(() => {
    if (!ready || notice) return
    latest.current = position
    if (channel.mode === 'waits' && Math.abs(position - saved.current) >= 15) { saved.current = position; send({ position }) }
  }, [channel.mode, notice, position, ready, send])
  useEffect(() => () => { if (channel.mode === 'waits' && latest.current > 0 && Math.abs(latest.current - saved.current) >= 1) send({ position: latest.current }) }, [channel.mode, send])

  // Reaching the end counts as watched if they saw at least half of it, however they came in.
  const seen = useRef({ at: startAt, total: 0, done: false })
  useEffect(() => {
    if (!ready || notice || seen.current.done) return
    const step = position - seen.current.at
    seen.current.at = position
    if (step > 0 && step < 3) seen.current.total += step
    if (position >= Math.max(duration / 2, duration - Math.max(finishRemaining, 3)) && seen.current.total >= duration / 2) { seen.current.done = true; onWatched() }
  }, [duration, finishRemaining, notice, onWatched, position, ready])

  const next = lineup(channel, now).find(entry => entry.id > item.id)
  const behind = channel.mode === 'going' && ready && now - item.start - position > 60
  if (failed) return <div ref={buttons(() => shared.surfing.listOpen ? shared.surfing.buttons : {})} className="contents"><Failure problem={localFailure(state.error ?? '')} tuned={tuned} channel={channel} addons={addons} tried={failures.length ? failures : [{ stream, reason: state.error ?? '' }]} onSources={player.openSources} {...shared} /><ChannelList {...shared} open={shared.surfing.listOpen} /></div>
  return <>
    {!begun ? <Cover channel={channel} title={item.media.name} detail={programmeLine(safe(item))} note="Tuning in…" onBack={shared.onBack} /> : null}
    <ChannelList {...shared} open={shared.surfing.listOpen} />
    {ready ? <div data-visible={controlsVisible} className="channel-over pointer-events-none absolute inset-x-6 bottom-[calc(var(--player-above-controls)+16px)] z-[6] flex items-end justify-between gap-4 opacity-0 transition-opacity duration-200 data-[visible=false]:invisible data-[visible=true]:opacity-100 max-[620px]:inset-x-4">
      <div className={cn('pointer-events-auto flex flex-wrap items-center gap-2', shared.surfing.listOpen && 'invisible')}>
        <span className="channel-clock mr-1 text-sm font-medium text-white/85 tabular-nums max-[620px]:hidden">{clockTime(now, { period: true })}</span>
        <Button className={overVideo} onClick={shared.surfing.openList}><Tv aria-hidden="true" /> Channels</Button>
        {position > 20 ? <Button className={overVideo} aria-label="Start over" onClick={() => seek(0)}><RotateCcw aria-hidden="true" /> <span className="max-[350px]:hidden">Start over</span></Button> : null}
        <Button className={overVideo} aria-label="Details" onClick={shared.onDetails}><Info aria-hidden="true" /> <span className="max-[620px]:hidden">Details</span></Button>
        {behind ? <Button className={overVideo} onClick={() => now < item.end ? seek(Math.min(now - item.start, duration - 1)) : shared.onLive()}><Radio aria-hidden="true" /> Back to live</Button> : null}
      </div>
      {next ? <div className="channel-next flex min-w-0 items-center gap-4 text-right max-[620px]:hidden"><div className="min-w-0"><p className="text-sm text-white/65">{channel.mode === 'waits' || behind ? 'Next' : `Next at ${clockTime(next.start)}`}</p><p className="truncate font-medium">{next.media.name}</p></div><Artwork {...picture(next)} className="h-[70px] w-[124px] shrink-0 rounded-lg" /></div> : null}
    </div> : null}
  </>
}

/** On a phone these can sit on the video itself, which may be white. */
const overVideo = 'bg-white/15 text-white hover:bg-white/25 pointer-coarse:h-11 pointer-coarse:bg-[#2a2c30]/85'

/** `rests` while there is nothing to choose on it. */
const Screen = ({ children, surfing, rests = false }: { children: React.ReactNode; surfing?: Shared['surfing']; rests?: boolean }) => <div data-rest={rests ? '' : undefined} ref={buttons(() => surfing && (rests || surfing.listOpen) ? surfing.buttons : {})} className="dark relative h-dvh overflow-hidden bg-black text-white">{children}</div>

function BackButton({ onBack }: { onBack: () => void }) {
  return <Button variant="ghost" size="icon-lg" type="button" aria-label="Back to the guide" onClick={onBack} className="player-top-controls absolute top-6 left-6 size-11 rounded-full bg-black/55 !p-0 text-white hover:bg-white/15 hover:text-white [&_svg]:size-[22px]"><ArrowLeft aria-hidden="true" /></Button>
}

function Cover({ channel, title, detail, note, onBack }: { channel?: Channel; title: string; detail?: string; note?: string; onBack: () => void }) {
  return <div className="absolute inset-0 z-[6] grid place-content-center justify-items-center gap-2 bg-black px-6 text-center" role="status">
    <BackButton onBack={onBack} />
    {channel ? <p className="text-sm font-medium text-primary"><span className="mr-2 tabular-nums">{channel.number}</span>{channel.name}</p> : null}
    <p className="text-3xl font-semibold tracking-tight">{title}</p>
    {detail ? <p className="text-sm text-white/65">{detail}</p> : null}
    {note ? <p className="mt-4 text-sm text-white/65">{note}</p> : null}
  </div>
}

/** `problem` is one on this computer, which the next programme would only run into as well. */
function Failure({ problem, addons, tried, nothing, tuned, channel, surfing, onBack, onNext, onRetry, onDetails, onSources }: Shared & {
  problem?: ReturnType<typeof localFailure>; addons: AddonRecord[]; tried: Tried; /** Said when nothing was tried. */ nothing?: string; tuned: Tuned; channel: Channel; /** Left out when there is none to choose. */ onSources?: () => void
}) {
  const { item } = tuned, next = problem ? undefined : lineup(channel, unixTime()).find(entry => entry.id > item.id)
  const hints = tellApart(tried.map(({ stream }) => stream), () => true)
  const sourceName = (stream: PlayableStream) => {
    const { name } = streamAddon(addons, stream), { title, size } = sourceFacts(stream, name)
    return [...new Set([title, size, name, hints.get(stream)])].filter(Boolean).join(', ')
  }
  return <div className={cn('absolute inset-0 z-[6] grid place-content-center-safe justify-items-center gap-3 overflow-y-auto bg-black/95 px-6 py-20 text-center', surfing.listOpen && 'min-[1100px]:pl-[560px]')} role="alert">
    <BackButton onBack={onBack} />
    <p className="text-2xl font-semibold tracking-tight">{problem?.title ?? <>{item.media.name} can’t be played right now</>}</p>
    {!problem && tried.length ? <ul aria-label="Sources tried" className="mt-1 grid w-full max-w-md gap-2 text-left text-sm">
      {tried.map(({ stream, reason }, index) => <li key={index} className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-4"><span className="font-medium [overflow-wrap:anywhere]">{sourceName(stream)}</span><span className="text-white/65">{failureDetail(reason)}</span></li>)}
    </ul> : <p className="max-w-md text-sm leading-6 text-white/65">{problem?.advice ?? nothing}</p>}
    <div className="mt-3 flex flex-wrap justify-center gap-2.5">
      {next ? <Button onClick={() => void onNext(false)}>Play {next.media.name} instead</Button> : null}
      {!problem && onSources ? <Button variant="secondary" onClick={onSources}><Layers aria-hidden="true" /> Choose a source</Button> : null}
      <Button variant="secondary" onClick={surfing.openList}><Tv aria-hidden="true" /> Another channel</Button>
      <Button variant="ghost" onClick={onRetry}>Try again</Button>
      <Button variant="ghost" onClick={onDetails}>Details</Button>
    </div>
  </div>
}

function ChannelList({ channels, surfing, open }: Pick<Shared, 'channels' | 'surfing'> & { open: boolean }) {
  const now = useNow(5)
  const list = useRef<HTMLUListElement>(null)
  const { highlighted } = surfing
  useEffect(() => { if (open) list.current?.querySelector('[aria-current]')?.scrollIntoView?.({ block: 'center' }) }, [highlighted, open])
  if (!open) return null
  return <nav aria-label="Channels" className="pointer-events-none absolute inset-y-0 left-0 z-[7] flex w-[min(600px,100%)] animate-in items-center bg-linear-to-r from-black/85 via-black/60 to-transparent pl-10 duration-150 fade-in-0 motion-reduce:animate-none max-[620px]:pl-3">
    <ul ref={list} onPointerMove={surfing.openList} className="no-scrollbar pointer-events-auto grid max-h-[calc(100dvh-260px)] w-[488px] max-w-[calc(100%-12px)] gap-1.5 overflow-y-auto py-4 [mask-image:linear-gradient(transparent,black_20px,black_calc(100%-20px),transparent)]">
      {channels.map(channel => {
        const item = onNow(channel, now), active = channel.id === highlighted
        return <li key={channel.id}><button type="button" aria-current={active ? 'true' : undefined} onClick={() => surfing.choose(channel.id)} className={cn('grid w-full grid-cols-[52px_1fr] items-center gap-x-5 rounded-xl px-6 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white max-[620px]:grid-cols-[36px_1fr] max-[620px]:gap-x-3 max-[620px]:px-3', active ? 'bg-[#f1f2f4] py-6 text-black' : 'py-3 text-white hover:bg-white/10')}>
          <span className={cn('text-right font-semibold tabular-nums', active ? 'text-[44px] leading-none max-[620px]:text-3xl' : 'text-3xl text-white/90 max-[620px]:text-2xl')}>{channel.number}</span>
          <span className="min-w-0"><span className={cn('block truncate font-medium', active ? 'text-2xl max-[620px]:text-lg' : 'text-xl max-[620px]:text-base')}>{item?.media.name ?? 'Nothing on'}</span><span className={cn('block truncate text-sm', active ? 'text-black/60' : 'text-white/60')}>{channel.name}</span>
            {item ? <span className={cn('mt-2.5 block h-1 overflow-hidden rounded-full', active ? 'bg-black/15' : 'bg-white/25')}><span className={cn('block h-full rounded-full', active ? 'bg-black' : 'bg-white/85')} style={{ width: `${Math.min(100, (now - item.start) / (item.end - item.start) * 100)}%` }} /></span> : null}
          </span>
        </button></li>
      })}
    </ul>
  </nav>
}
