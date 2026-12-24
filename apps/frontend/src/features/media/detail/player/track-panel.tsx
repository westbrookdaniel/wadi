import { Captions, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Languages, RotateCcw, Type, Volume2 } from 'lucide-react'
import { Tabs } from 'radix-ui'
import { useState, type ReactNode } from 'react'
import { currentLook, sizeLabel, styleOf, subtitleLooks } from '@/features/settings/subtitle-styles'
import type { Elsewhere, TrackType } from './elsewhere'
import { PlayerPanel } from './player-panel'
import type { LocalPlaybackState } from './state'
import { StylePage } from './subtitle-style-page'
import { describeAudioTracks, groupSubtitles, splitLanguages, subtitlesIn, type AudioTrack, type SubtitleGroup } from './tracks'
import type { useSubtitles } from './use-subtitles'

type Subtitles = Pick<ReturnType<typeof useSubtitles>, 'tracks' | 'selected' | 'failed' | 'pictures' | 'sync' | 'loading' | 'onRetry' | 'select' | 'move'>
type Audio = { tracks: AudioTrack[]; selected: AudioTrack | null; onSelect: (track: AudioTrack) => void }
export type TrackPage = 'tracks' | 'style'
type Props = {
  /** Null while closed. */
  page: TrackPage | null; onPage: (page: TrackPage | null) => void
  subtitles: Subtitles
  /** Null while something else plays the sound. */
  audio: Audio | null
  /** Languages this file lacks, which other sources say they have. */
  elsewhere: Record<TrackType, Elsewhere[]> & { onPick: (type: TrackType, row: Elsewhere) => void }
  preferences: LocalPlaybackState; onChange: (patch: Partial<LocalPlaybackState>) => void
  /** Only when this title looks different from the viewer's settings. */
  onResetStyle?: () => void
  /** Such as "film". */
  title: string
  /** Only when something was chosen for this title. */
  onForget?: () => void
}

/** What is heard and read, beside the video that is playing. */
export function TrackPanel({ page, onPage, ...props }: Props) {
  // It stays as it was while it slides away.
  const [last, setLast] = useState(page)
  if (page !== null && last !== page) setLast(page)
  const style = (page ?? last) === 'style'
  // The way back starts where it was left.
  const [styled, setStyled] = useState(false)
  if (page === null && styled) setStyled(false)
  if (page === 'style' && !styled) setStyled(true)
  const [tab, setTab] = useState<TrackType>('subtitles')
  const panel = <PlayerPanel open={page !== null} onOpenChange={open => { if (!open) onPage(null) }} title={style ? 'Subtitle style' : 'Audio & subtitles'}
    heading={style ? undefined : <Tabs.List aria-label="Audio & subtitles" className="track-tabs">
      <Tabs.Trigger value="subtitles"><Captions aria-hidden="true" />Subtitles</Tabs.Trigger>
      <Tabs.Trigger value="audio"><Volume2 aria-hidden="true" />Audio</Tabs.Trigger>
    </Tabs.List>}
    description={style ? 'Changes show on the video straight away.' : 'Changes start straight away.'} onBack={style ? () => onPage('tracks') : undefined}>
    {style ? <StylePage value={props.preferences} onChange={props.onChange} onReset={props.onResetStyle} /> : <Tracks {...props} fromStyle={styled} onStyle={() => onPage('style')} />}
  </PlayerPanel>
  // One list at a time, because the same language can be in both.
  return <Tabs.Root className="contents" value={tab} onValueChange={value => setTab(value as TrackType)}>{panel}</Tabs.Root>
}

/** More languages than this start out folded away. */
const fewLanguages = 6

function Tracks({ subtitles, audio, elsewhere, preferences, title, onForget, onStyle, fromStyle }: Omit<Props, 'page' | 'onPage' | 'onChange' | 'onResetStyle'> & { onStyle: () => void; fromStyle: boolean }) {
  const { tracks, selected, pictures, loading, onRetry } = subtitles
  // Kept while this is open, so that nothing moves away from under a finger.
  const [wanted] = useState(() => [selected?.language, preferences.preferredSubtitleLanguage, navigator.language, audio?.selected?.language, 'en'].filter(language => language && language !== 'und') as string[])
  const [all, setAll] = useState(false)
  const groups = groupSubtitles(tracks), { first, rest } = splitLanguages(groups, wanted)
  const folded = first.length > 0 && groups.length > fewLanguages
  const rows = (list: SubtitleGroup[]) => list.map(group => <LanguageRow key={group.name} group={group} subtitles={subtitles} />)
  const forget = onForget ? <button type="button" aria-label={`Use my defaults for this ${title}`} onClick={onForget}><RotateCcw aria-hidden="true" /><strong>Use my defaults</strong><span>For this {title}</span></button> : null
  // Last, because these can come late and would move what is below them.
  const others = (type: TrackType) => <OtherSources rows={elsewhere[type]} onPick={row => elsewhere.onPick(type, row)} />
  return <>
    <Tabs.Content value="audio" tabIndex={-1} className="track-tab">
      {audio?.tracks.length ? <AudioTracks {...audio} /> : elsewhere.audio.length ? null : <section aria-label="Audio"><p className="source-problem">No other audio found.</p></section>}
      {forget ? <section aria-label="More" className="source-fixes track-more-rows">{forget}</section> : null}
      {others('audio')}
    </Tabs.Content>
    <Tabs.Content value="subtitles" tabIndex={-1} className="track-tab">
      <section aria-label="Subtitles">
        {tracks.length ? <TrackRow title="Off" on={!selected} onPress={() => subtitles.select(null)} /> : null}
        {rows(folded ? first : [...first, ...rest])}
        {folded ? <button type="button" className="source-fold" aria-expanded={all} onClick={() => setAll(!all)}><Languages aria-hidden="true" /><span>{all ? 'Fewer languages' : 'All languages'}</span><span>{all ? null : groups.length}</span><ChevronDown aria-hidden="true" /></button> : null}
        {folded && all ? rows(rest) : null}
        {loading ? <p role="status" className="source-problem">Looking for {tracks.length ? 'more' : 'subtitles'}…</p>
          : onRetry ? <p role="status" className="source-problem">Your addons didn't answer. <button type="button" className="track-link" onClick={onRetry}>Try again</button></p>
            : !tracks.length ? <p className="source-problem">{pictures.length ? pictureNote(pictures) : 'No subtitles found.'}</p> : null}
      </section>
      {selected ? <SyncControl value={subtitles.sync} usual={preferences.subtitleDelay} onChange={subtitles.move} /> : null}
      {tracks.length || forget ? <section aria-label="More" className="source-fixes track-more-rows">
        {tracks.length ? <button type="button" autoFocus={fromStyle} aria-label={`Subtitle style, ${styleSummary(preferences)}`} onClick={onStyle}><Type aria-hidden="true" /><strong>Subtitle style</strong><span>{styleSummary(preferences)}</span><ChevronRight aria-hidden="true" /></button> : null}
        {forget}
      </section> : null}
      {others('subtitles')}
    </Tabs.Content>
  </>
}

/** Shown before the rest are folded away. */
const fewSources = 4

function OtherSources({ rows, onPick }: { rows: Elsewhere[]; onPick: (row: Elsewhere) => void }) {
  const [all, setAll] = useState(false)
  if (!rows.length) return null
  // A fold for one row would take as much room.
  const folded = rows.length > fewSources + 1
  return <section aria-label="From another source" className="source-fixes track-elsewhere">
    <h3 className="source-heading">From another source</h3>
    {(folded && !all ? rows.slice(0, fewSources) : rows).map(row => <button key={row.name} type="button" aria-label={[row.name, row.becomes].filter(Boolean).join(', ')} onClick={() => onPick(row)}><strong>{row.name}</strong><span>{row.becomes}</span><ChevronRight aria-hidden="true" /></button>)}
    {folded ? <button type="button" className="source-fold" aria-expanded={all} onClick={() => setAll(!all)}><Languages aria-hidden="true" /><span>{all ? 'Fewer languages' : 'All languages'}</span><span>{all ? null : rows.length}</span><ChevronDown aria-hidden="true" /></button> : null}
  </section>
}

function styleSummary(preferences: LocalPlaybackState) {
  const style = styleOf(preferences), look = currentLook(style)
  return `${sizeLabel(style)}, ${look ? subtitleLooks[look].label.toLowerCase() : 'your own look'}`
}

function pictureNote(languages: string[]) {
  const names = languages.length > 3 ? `${languages.slice(0, 3).join(', ')} and ${languages.length - 3} more` : languages.join(', ')
  return `This file has ${names} as pictures, which can't be shown here.`
}

/** One language. Any other tracks for it open underneath. */
function LanguageRow({ group, subtitles: { selected, failed, select } }: { group: SubtitleGroup; subtitles: Subtitles }) {
  const [open, setOpen] = useState(false)
  const on = group.tracks.find(track => track.id === selected?.id)
  const usable = group.tracks.filter(track => !failed.includes(track.id))
  const best = on ?? subtitlesIn(usable, group.language)[0] ?? usable[0] ?? group.tracks[0]
  const name = group.tracks.find(track => track.id === best.id)?.name
  const note = failed.includes(best.id) ? "Couldn't load" : undefined
  if (group.tracks.length === 1) return <TrackRow title={group.name} detail={name} note={note} on={Boolean(on)} onPress={() => select(best.id)} />
  return <div className="track-group" data-open={open || undefined}>
    <TrackRow title={group.name} detail={name} note={note} on={Boolean(on)} onPress={() => select(best.id)}
      more={<button type="button" className="track-count" aria-expanded={open} aria-label={`${group.tracks.length} tracks in ${group.name}`} onClick={() => setOpen(!open)}>{group.tracks.length}<ChevronDown aria-hidden="true" /></button>} />
    {open ? <div role="group" aria-label={`${group.name} tracks`}>
      {group.tracks.map(track => <TrackRow key={track.id} title={track.name} small note={failed.includes(track.id) ? "Couldn't load" : undefined} on={track.id === on?.id} onPress={() => select(track.id)} />)}
    </div> : null}
  </div>
}

function TrackRow({ title, detail, note, on, small, more, onPress }: { title: string; detail?: string; note?: string; on: boolean; small?: boolean; more?: ReactNode; onPress: () => void }) {
  return <div className="track-row" data-on={on || undefined} data-small={small || undefined}>
    <button type="button" className="track-main" aria-label={[title, detail, note].filter(Boolean).join(', ')} aria-pressed={on} onClick={onPress}>
      <span className="source-words"><span className="source-title">{title}</span>{detail || note ? <span className="source-facts">{note ? <span className="source-note">{note}</span> : null}{detail ? <span>{detail}</span> : null}</span> : null}</span>
      {on ? <Check aria-hidden="true" /> : null}
    </button>
    {more}
  </div>
}

function AudioTracks({ tracks, selected, onSelect }: Audio) {
  const rows = describeAudioTracks(tracks)
  return <section aria-label="Audio">
    {rows.map((row, index) => <TrackRow key={row.id} title={row.language} detail={row.detail} on={row.id === selected?.id} onPress={() => onSelect(tracks[index])} />)}
  </section>
}

const seconds = (value: number) => `${Math.round(Math.abs(value) * 10) / 10} s`

/** Moves the words to where they are spoken. */
function SyncControl({ value, usual, onChange }: { value: number; usual: number; onChange: (value: number) => void }) {
  const step = (by: number, icon: ReactNode) => <button type="button" aria-label={`${Math.abs(by)} seconds ${by < 0 ? 'earlier' : 'later'}`} onClick={() => onChange(value + by)}>{icon}<span aria-hidden="true">{Math.abs(by)}</span></button>
  return <section aria-label="Out of sync?" className="track-sync">
    <h3 className="source-heading">Out of sync?{value !== usual ? <button type="button" className="track-link" onClick={() => onChange(usual)}>Reset</button> : null}</h3>
    <div>
      <div role="group" aria-label="Earlier">{step(-0.5, <ChevronsLeft aria-hidden="true" />)}{step(-0.1, <ChevronLeft aria-hidden="true" />)}<small aria-hidden="true">Earlier</small></div>
      <p role="status">{value ? `${seconds(value)} ${value < 0 ? 'earlier' : 'later'}` : 'No change'}</p>
      <div role="group" aria-label="Later">{step(0.1, <ChevronRight aria-hidden="true" />)}{step(0.5, <ChevronsRight aria-hidden="true" />)}<small aria-hidden="true">Later</small></div>
    </div>
  </section>
}
