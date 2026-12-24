import { onlineManager, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Copy, Download, ExternalLink, Info, Layers, LoaderCircle, Play, RotateCcw, RotateCw, SkipForward } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'

import { queryKeys } from '@/api/queries'
import type { PlaybackPreferences } from '@/api/types'
import { Artwork } from '@/components/artwork'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogTitle, Dialog, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { externalPlayerName, isHandheld, openExternalPlayback, startsPartway } from '@/features/media/detail/external-players'
import { CopyByHand } from '@/features/media/detail/player/copy-stream-link'
import { formatTimestamp } from '@/features/media/detail/player/format-timestamp'
import { SourceList, SourcesHeading } from '@/features/media/detail/source-list'
import { getStreamUrl } from '@/features/media/detail/stream-playback'
import type { PlayableStream } from '@/features/media/detail/types'
import { useCopyLink } from '@/features/media/detail/use-copy-link'
import { useExternalLaunch } from '@/features/media/detail/use-external-launch'
import { useSourcePick } from '@/features/media/detail/use-source-pick'
import { useStreams } from '@/features/media/detail/use-streams'
import { useIsPhone } from '@/hooks/use-media-query'
import { isShortcutBlocked } from '@/lib/keyboard'
import { cn } from '@/lib/utils'
import { usePlaybackDefaults } from '@/store/use-playback-defaults'

import { clockTime, joinAt, lineup, moveOn, numberColour, onNow, programmeLine, toMedia, toTarget, useGuide, useNow, type Channel, type OpenMedia, type Programme } from './channels'
import { forgetRemembered, readOpened, readRemembered, saveOpened, type Opened, type Showing } from './opened-channel'
import { useChannelSurfing } from './use-channel-surfing'
import { markWatched } from './use-programme-reports'

const unixTime = () => Date.now() / 1000
/** How long another app has to cover this page before it looks as if none did. */
const COVER_MS = 2500
const DOUBLE_TAP_MS = 600
/** What was asked for last. It stays until the player has been given it. */
type Wanted = Showing & { stream?: PlayableStream; again?: boolean }
/** `finding` opens the player as soon as there is a source. Nothing else does that without a press. */
type Phase = 'idle' | 'moving' | 'finding' | 'opening' | 'nothing' | 'offline' | 'stuck'

/** A channel whose videos play in another app. It opens that app, and is what the viewer comes back to. */
export function ExternalChannel({ id, startOver, asked, preferences, onTuned, onBack, onPlayHere, onOpenMedia }: {
  id: string; startOver: boolean
  /** The viewer has just chosen this channel, so it opens straight away. */
  asked: boolean
  preferences: PlaybackPreferences
  onTuned: (id: string) => void; onBack: () => void; onPlayHere: (showing: Showing) => void; onOpenMedia: OpenMedia
}) {
  const client = useQueryClient(), now = useNow(5), phone = useIsPhone()
  const { guide, refresh } = useGuide()
  const { ready } = usePlaybackDefaults()
  const copying = preferences.stream_action === 'copy', playlist = !copying && preferences.external_player_preset === 'm3u'
  const player = copying ? null : externalPlayerName(preferences), playerName = player ?? 'your player'

  const [tunedId, setTunedId] = useState(id)
  const [saved, setOpened] = useState<Opened | null>(readOpened)
  const [remembered] = useState(readRemembered)
  const [wanted, setWanted] = useState<Wanted | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [arriving, setArriving] = useState(asked)
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const { failure, launch, dismiss } = useExternalLaunch()

  const channels = useMemo(() => (guide?.channels ?? []).filter(entry => entry.items.length), [guide])
  const channel = guide?.channels.find(entry => entry.id === tunedId)
  // After a cold start the guide says which programme it was. The source has to be found again.
  const kept = saved ? undefined : channel?.items.find(entry => entry.id === remembered?.item)
  const opened = remembered && kept ? { ...remembered, item: kept, stream: undefined } : saved
  // What is in the other app, while it is still this channel's programme.
  const record = opened && channel && opened.channel === tunedId && (channel.mode === 'going' || channel.items[0]?.id === opened.item.id) ? opened : null
  const timetabled = (showing: Showing) => showing.live && channel?.mode === 'going'
  const over = record ? now >= record.until : false
  const waits = channel?.mode === 'waits'
  const current = !channel ? undefined : waits ? channel.items[0] : onNow(channel, now)
  const busy = phase === 'finding' || phase === 'opening' || phase === 'moving'
  const pending = wanted && (busy || !timetabled(wanted) || now < wanted.item.end) ? wanted : null
  const showing: Showing | null = pending ?? (record && (!over || waits) ? record : current ? { channel: tunedId, item: current, live: Boolean(record) || !startOver } : null)
  const item = showing?.item
  const asking = over && waits && !pending
  /** What the main button goes back to. */
  const again = record && !pending && (!over || waits) ? record : null

  const target = item && toTarget(item)
  const streams = useStreams(target?.mediaType ?? '', target?.videoId ?? target?.mediaId ?? '', ready && Boolean(target) && (phase === 'finding' || sourcesOpen))
  const { pick } = useSourcePick(streams, target)
  const missing = (phase === 'nothing' || phase === 'offline') && Boolean(pending)

  /** Hands a source to the player. Pressing something else before it answers wins. */
  const turn = useRef(0)
  const [covering, setCovering] = useState(false), [uncovered, setUncovered] = useState(false)
  const handOver = (what: Wanted, stream: PlayableStream) => {
    const mine = ++turn.current, url = getStreamUrl(stream), on = guide?.channels.find(entry => entry.id === what.channel)
    if (!on) return
    const place = joinAt(on, what.item, what.live)
    // A place Wadi doesn't know is left to the player, which may remember it.
    const startAt = on.mode === 'going' && what.live ? place : what.again || what.live && !place ? undefined : place
    setWanted({ ...what, stream }); setPhase('opening')
    launch(stream, async () => {
      try {
        if (!url) throw new Error('This source has no link to play.')
        if (!copying) await openExternalPlayback(url, preferences, startAt)
        if (mine !== turn.current) return
        const next = what.again && record ? { ...record, stream } : { channel: what.channel, item: what.item, live: what.live, at: unixTime(), until: on.mode === 'going' && what.live ? what.item.end : unixTime() + what.item.end - what.item.start - place, stream }
        saveOpened(next); setOpened(next); setWanted(null); setCovering(!copying && !playlist && isHandheld())
      } finally { if (mine === turn.current) setPhase('idle') }
    })
  }
  /** Only ever called for a press. `stayed` is false when the viewer has looked away since. */
  const begin = (what: Wanted, stayed = true) => {
    ++turn.current
    dismiss(); setCovering(false); setUncovered(false); setSourcesOpen(false); setArriving(false)
    if (what.stream) handOver(what, what.stream)
    else { setWanted(what); setPhase(stayed && !document.hidden ? 'finding' : 'idle') }
  }

  if (arriving && guide) {
    setArriving(false)
    if (current) { setWanted({ channel: tunedId, item: current, live: !startOver }); setPhase('finding') }
  }
  const searched = ready && !streams.isFetching && (streams.isSuccess || streams.isError)
  // Sources that turn up later wait for a press as well.
  if (phase === 'finding' && searched && !pick) setPhase('nothing')
  // Without a connection the search would wait for one, and open the player whenever that came back.
  const online = useSyncExternalStore(changed => onlineManager.subscribe(changed), () => onlineManager.isOnline())
  if (phase === 'finding' && !online && !pick) setPhase('offline')
  if (phase === 'offline' && online) setPhase('idle')
  const found = phase === 'finding' ? pick?.stream : undefined
  // Handing over ends the phase, and React draws that before anything else can run this again.
  // eslint-disable-next-line react-hooks/set-state-in-effect -- Opening another app is the effect, and what is shown follows from it.
  useEffect(() => { if (found && wanted) handOver(wanted, found) })
  // Whoever looks away while a source is being found gets a button when they come back, not another app.
  const timesAway = useRef(0)
  useEffect(() => {
    const onHide = () => { if (document.hidden) { ++timesAway.current; setArriving(false); setPhase(value => value === 'finding' ? 'idle' : value) } }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [])
  useEffect(() => {
    if (!covering) return
    const timer = setTimeout(() => setUncovered(true), COVER_MS)
    const onHide = () => { if (document.hidden) { setCovering(false); setUncovered(false) } }
    document.addEventListener('visibilitychange', onHide)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onHide) }
  }, [covering])

  /** The second tap of a double tap is not another press, whatever it lands on by then. */
  const tapped = useRef({ on: '', at: 0 })
  useEffect(() => { if (asked) tapped.current = { on: 'guide', at: performance.now() } }, [asked])
  const doubled = (on: string) => {
    const at = performance.now(), last = tapped.current
    if (at - last.at < DOUBLE_TAP_MS && (last.on === on || last.on === 'guide')) return true
    tapped.current = { on, at }
    return false
  }
  const play = () => {
    if (busy || !showing) return
    if (missing) void client.resetQueries({ queryKey: queryKeys.streams(target!.mediaType, target!.videoId ?? target!.mediaId) })
    begin(again ? { ...again, again: true } : { ...showing, stream: pending?.stream, again: pending?.again })
  }
  const tune = (next: string) => {
    if (doubled(next)) return
    if (next === tunedId) { play(); return }
    const to = channels.find(entry => entry.id === next), on = to && (to.mode === 'waits' ? to.items[0] : onNow(to, unixTime()))
    setTunedId(next); onTuned(next); forgetRemembered()
    if (on) begin({ channel: next, item: on, live: true })
    else { ++turn.current; dismiss(); setWanted(null); setPhase('idle') }
  }
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => { if (root.current) root.current.scrollTop = 0 }, [tunedId])
  const surfing = useChannelSurfing(channels, tunedId, tune, true)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape' && !isShortcutBlocked(event)) onBack() }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onBack])

  const following = !channel || !item ? undefined : waits ? channel.items[1] ?? channel.items[0] : lineup(channel, now).find(entry => entry.id > item.id)
  const next = async () => {
    if (!channel || !item || !following || phase === 'moving') return
    const fill = (items: Programme[]) => { if (items.length < 5) void refresh() }
    // It joined partway or skipped ahead, so a live channel says nothing about what was watched.
    if (!waits) { fill(channel.items); begin({ channel: channel.id, item: following, live: false }); return }
    const mine = ++turn.current, away = timesAway.current
    dismiss(); setPhase('moving')
    const moved = await moveOn(client, channel, item)
    // What never opened in the other app can't have been watched there.
    if (moved && record?.item.id === item.id) markWatched(client, item)
    // Only now, or an answer from before it moved on could put this programme back.
    if (moved) fill(moved.items)
    if (mine !== turn.current) return
    if (!moved) { setPhase('stuck'); return }
    if (moved.items[0]) begin({ channel: channel.id, item: moved.items[0], live: false }, away === timesAway.current)
    else { setWanted(null); setPhase('idle') }
  }

  const link = useCopyLink(copying && again?.stream ? getStreamUrl(again.stream) : null)
  const failed = !busy && (failure?.message || uncovered && `${sentence(playerName)} doesn’t seem to have opened. Try again, or check that it’s installed.`)
  const problem = phase === 'stuck' ? 'Wadi couldn’t save that. Check your connection and try again.'
    : missing ? phase === 'offline' ? offline : noSource(streams, item) : failed || null
  const opening = copying ? 'Getting the link' : playlist ? 'Getting the playlist' : `Opening ${playerName}`
  // Without its source the player can only be opened again, perhaps with another one.
  const back = again?.stream ? `Back to ${playerName}` : `Open in ${playerName}`
  const main = busy ? { icon: <LoaderCircle className="animate-spin motion-reduce:[animation-duration:5s]" />, label: opening, onClick: play }
    : asking ? { icon: <SkipForward />, label: following ? `Yes, play ${nextName(following, item!)}` : 'Yes', onClick: () => void next() }
    : missing || failed ? { icon: <RotateCw />, label: 'Try again', onClick: play }
    : copying ? again?.stream ? { icon: <Copy />, label: link.status === 'copied' ? 'Link copied' : 'Copy link', onClick: () => void link.copy() } : { icon: <Copy />, label: 'Get the link', onClick: play }
    : playlist ? { icon: <Download />, label: 'Download playlist', onClick: play }
    : { icon: <ExternalLink />, label: again ? back : `Play in ${playerName}`, onClick: play }

  const openSources = () => { if (phase === 'finding') setPhase('idle'); setArriving(false); setSourcesOpen(true) }
  const place = channel && showing && !asking ? timetabled(showing) ? Math.max(0, now - item!.start) : showing.live ? joinAt(channel, item!, true) : 0 : 0
  const startAgain = item && !copying ? <Choice key="over" icon={<RotateCcw />} label="Start over" disabled={phase === 'moving'} onClick={() => { if (!doubled('over')) begin({ channel: tunedId, item, live: false, stream: again?.stream ?? pending?.stream }) }} /> : null
  const goNext = <Choice key="next" icon={<SkipForward />} label="Play next" disabled={phase === 'moving' || !following} onClick={() => { if (!doubled('next')) void next() }} />
  const choose = <Choice key="source" icon={<Layers />} label="Choose a source" onClick={openSources} />

  return <div ref={root} className="channel-screen" onKeyDown={event => { if (event.key === 'Enter' && event.repeat) event.preventDefault() }}>
    {item ? <Artwork eager key={item.id} src={item.art ?? item.media.background} fallback={item.media.poster} className="channel-art" /> : null}
    <div className="channel-top player-top-controls">
      <RoundButton label="Back to the guide" onClick={onBack}><ArrowLeft aria-hidden="true" /></RoundButton>
      {item ? <span className="flex gap-2.5"><RoundButton label="Details" onClick={() => onOpenMedia(toMedia(item.media), item.video)}><Info aria-hidden="true" /></RoundButton><RoundButton label="Sources" onClick={openSources}><Layers aria-hidden="true" /></RoundButton></span> : null}
    </div>
    <main className="channel-now">
      {channel ? <p className={cn('text-sm font-semibold', numberColour[channel.colour])}><span className="mr-2 tabular-nums">{channel.number}</span>{channel.name}</p> : null}
      {channel && showing && item ? <>
        <h1>{item.media.name}</h1>
        {programmeLine(item) ? <p className="line-clamp-2 text-sm text-muted-foreground">{programmeLine(item)}</p> : null}
        <Progress channel={channel} showing={showing} opened={busy || copying ? null : again} asking={asking} now={now} />
        {!problem && !copying && place >= 60 && !startsPartway(preferences) ? <p className="channel-note">Skip to <strong className="tabular-nums">{formatTimestamp(place)}</strong> in {playerName}.</p> : null}
        {problem ? <p role="alert" className="channel-note">{problem}</p> : null}
        <div className="channel-actions">
          <Button className="channel-main" aria-disabled={busy || undefined} onClick={() => { if (!busy && !doubled('main')) main.onClick() }}>{main.icon}<span className="truncate">{main.label}</span></Button>
          {missing ? <>{choose}{goNext}</> : failed ? <>{choose}<Choice icon={<Play />} label="Play in Wadi" onClick={() => onPlayHere({ channel: showing.channel, item, live: showing.live })} /></>
            : asking ? <><Choice icon={copying ? <Copy /> : <ExternalLink />} label={copying ? again?.stream ? 'Copy link' : 'Get the link' : playlist ? 'Playlist' : back} disabled={phase === 'moving'} onClick={copying && again?.stream ? () => void link.copy() : () => { if (!doubled('back')) play() }} />{startAgain}</>
            : <>{startAgain}{goNext}</>}
        </div>
        {link.status === 'fallback' ? <CopyByHand url={getStreamUrl(again!.stream!)} onClose={link.reset} /> : null}
        <p role="status" className="sr-only">{busy ? opening : link.status === 'copied' ? 'Link copied' : again?.stream && !asking && !problem && !copying ? playlist ? 'Playlist downloaded' : `Opened in ${playerName}` : ''}</p>
      </> : <>
        <h1>{!guide ? 'Opening the guide…' : channel ? 'Nothing on this channel yet' : 'This channel isn’t there any more'}</h1>
        {guide ? <p className="text-sm text-muted-foreground">Choose another channel, or go back to the guide.</p> : null}
      </>}
    </main>
    <Channels channels={channels} tunedId={tunedId} highlighted={surfing.highlighted} now={now} onChoose={surfing.choose} />
    <Dialog open={sourcesOpen && Boolean(target)} onOpenChange={setSourcesOpen}>
      <ReturnFocusDialogContent sheet={phone} className="content-start sm:max-w-lg">
        <DialogTitle className="pr-8"><SourcesHeading sources={streams}>Sources</SourcesHeading></DialogTitle>
        <DialogDescription className="sr-only">{copying ? 'The one you choose gives the link.' : `The one you choose opens in ${playerName}.`}</DialogDescription>
        <SourceList sources={streams} target={target} onPlay={stream => { if (showing) begin({ ...showing, stream, again: Boolean(again) }) }} />
      </ReturnFocusDialogContent>
    </Dialog>
  </div>
}

function Progress({ channel, showing: { item, live }, opened, asking, now }: { channel: Channel; showing: Showing; opened: Opened | null; asking: boolean; now: number }) {
  const length = item.end - item.start
  // Wadi can't see into the other app, so away from the timetable the bar only shows a place it was told about.
  const timetabled = live && channel.mode === 'going', done = asking ? length : timetabled ? now - item.start : joinAt(channel, item, live)
  const minutes = Math.max(1, Math.round(length / 60)), hours = Math.floor(minutes / 60)
  return <>
    <div className="channel-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.max(0, done / length * 100))}%` }} /></div>
    <p className="flex justify-between gap-4 text-[13px] text-muted-foreground tabular-nums">
      <span>{asking ? 'Did you finish it?' : timetabled ? opened ? `${Math.max(1, Math.floor(done / 60))} min in` : `Started ${clockTime(item.start)}` : opened ? `Opened at ${clockTime(opened.at)}` : done ? `Left at ${formatTimestamp(done)}` : 'From the beginning'}</span>
      <span>{timetabled ? `Until ${clockTime(item.end)}` : [hours && `${hours} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(' ')}</span>
    </p>
  </>
}

function Channels({ channels, tunedId, highlighted, now, onChoose }: { channels: Channel[]; tunedId: string; highlighted: string; now: number; onChoose: (id: string) => void }) {
  const list = useRef<HTMLUListElement>(null), before = useRef(highlighted), any = channels.length > 0
  useEffect(() => {
    const row = [...list.current?.querySelectorAll<HTMLElement>('[data-channel]') ?? []].find(entry => entry.dataset.channel === highlighted)
    if (!list.current || !row) return
    // On a short phone the whole screen scrolls too, and should stay on what is playing.
    if (highlighted === tunedId) list.current.scrollTop = row.offsetTop - list.current.offsetTop - row.offsetHeight
    else row.scrollIntoView?.({ block: 'nearest' })
    if (before.current !== highlighted) row.focus({ preventScroll: true })
    before.current = highlighted
  }, [highlighted, tunedId, any])
  if (!any) return null
  return <nav className="channel-list" aria-labelledby="channel-list-title">
    <h2 id="channel-list-title">Channels</h2>
    <ul ref={list}>{channels.map(channel => {
      const item = channel.mode === 'waits' ? channel.items[0] : onNow(channel, now), tuned = channel.id === tunedId
      return <li key={channel.id}><button type="button" data-channel={channel.id} data-highlighted={channel.id === highlighted || undefined} aria-current={tuned ? 'true' : undefined} onClick={() => onChoose(channel.id)}>
        <span className="text-right text-lg font-semibold tabular-nums">{channel.number}</span>
        <span aria-hidden="true" className="contents"><Artwork src={item?.art ?? item?.media.background} fallback={item?.media.poster} className="h-[38px] w-[62px] rounded-[7px]" /></span>
        <span className="min-w-0"><span className="block truncate text-[15px] font-medium">{item?.media.name ?? 'Nothing on'}</span><span className="block truncate text-[13px] text-muted-foreground">{channel.name}{item && !tuned && channel.mode === 'going' ? `, until ${clockTime(item.end)}` : ''}</span></span>
      </button></li>
    })}</ul>
  </nav>
}

const RoundButton = ({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) =>
  <Button type="button" variant="ghost" size="icon-lg" aria-label={label} onClick={onClick} className="size-11 rounded-full bg-black/55 !p-0 text-white hover:bg-black/75 hover:text-white dark:hover:bg-black/75 [&_svg]:size-[22px]">{children}</Button>
const Choice = ({ icon, label, disabled, onClick }: { icon: ReactNode; label: string; disabled?: boolean; onClick: () => void }) =>
  <Button type="button" variant="secondary" aria-disabled={disabled || undefined} className="aria-disabled:opacity-50" onClick={disabled ? undefined : onClick}>{icon}<span className="truncate">{label}</span></Button>

const offline = 'You’re offline. Connect, then try again.'
const sentence = (text: string) => text[0].toUpperCase() + text.slice(1)
const nextName = (next: Programme, item: Programme) => next.video && next.label && next.media.id === item.media.id ? next.label : next.media.name
function noSource(streams: ReturnType<typeof useStreams>, item?: Programme) {
  if (!navigator.onLine) return offline
  if (streams.data.length) return 'There is nothing here for Wadi to pick. Choose a source yourself.'
  if (streams.error || streams.addons.length && streams.addons.every(addon => addon.state === 'failed')) return 'None of your addons answered.'
  return `None of your addons has a source for ${item?.video && item.label || item?.media.name}.`
}
