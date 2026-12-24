import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { subtitlesQuery, type SubtitleQueryContext } from '@/api/queries'
import type { AddonRecord } from '@/api/types'
import { toast } from '@/components/ui/toast-context'
import { useAppStore } from '@/store/app-store'
import { streamAddon } from '../addon-name'
import { clearSubtitleChoice, readSubtitleChoice, saveSubtitleChoice } from '../playback-session'
import type { PlayableStream, PlaybackTarget } from '../types'
import type { LocalPlaybackState, PlayerState } from './state'
import { languageName } from './subtitle-utils'
import { chooseSubtitle, shortHash, sourceKey, subtitleTracks, type SubtitleChoice } from './tracks'
import { useSubtitleTrack } from './use-subtitle-track'

/** How far subtitles can be moved, in seconds. */
const furthest = 60
/** Lines shown at once. Styled files draw signs, and the same words, many times over. */
const mostLines = 12
/** Films and episodes this device remembers a move for, in each title. */
const remembered = 40

type Progress = { file: string; current: string | null; failed: string[]; /** The language already said to be missing. */ told: string | null }
const untried: Omit<Progress, 'file'> = { current: null, failed: [], told: null }

/** Which subtitles a video has, which are on, and what they say now. */
export function useSubtitles({ target, stream, state, ready, audio, addons, preferences, onChange, time }: {
  target: PlaybackTarget
  stream: PlayableStream
  state: PlayerState
  /** This title's own choices are known. */
  ready: boolean
  /** The language being heard. */
  audio: string | null
  addons: AddonRecord[] | undefined
  preferences: LocalPlaybackState
  onChange: (patch: Partial<LocalPlaybackState>) => void
  time: number
}) {
  const requestId = target.videoId ?? target.mediaId
  const context = useMemo<SubtitleQueryContext>(() => {
    const { videoHash, videoSize, filename } = stream.behaviorHints ?? {}
    return {
      videoId: target.videoId,
      videoHash: typeof videoHash === 'string' ? videoHash : null,
      videoSize: Number.isFinite(videoSize) ? Number(videoSize) : null,
      filename: typeof filename === 'string' ? filename : null,
    }
  }, [stream.behaviorHints, target.videoId])
  const query = useQuery(subtitlesQuery(target.mediaType, requestId, { enabled: Boolean(target.mediaType && requestId), context }))
  // The player finds these once it opens the file, and the web player can't read them yet.
  const inFile = !state.sourceUrl || state.sourceUrl === stream.url ? state.subtitleTracks : undefined
  const tracks = useMemo(() => subtitleTracks(inFile, stream.subtitles, query.data, id => streamAddon(addons, { addon_id: id }).name), [inFile, stream.subtitles, query.data, addons])
  const pictures = useMemo(() => [...new Set((inFile ?? []).filter(track => !track.url).map(track => languageName(track.language)))], [inFile])

  const source = sourceKey(stream), video = JSON.stringify([target.mediaType, target.mediaId, target.videoId])
  // What was picked for this title, and whether that was during this video.
  const owner = `${useAppStore(state => state.activeProfileId)} ${video}`
  const [own, setOwn] = useState<{ owner: string; choice?: SubtitleChoice; now: boolean }>(() => ({ owner, choice: readSubtitleChoice(target), now: false }))
  if (own.owner !== owner) setOwn({ owner, choice: readSubtitleChoice(target), now: false })
  // Another file has its own tracks, and a bad one may work the next time.
  const file = `${video} ${source}`
  const [progress, setProgress] = useState<Progress>({ file, ...untried })
  const { current, failed, told }: Omit<Progress, 'file'> = progress.file === file ? progress : untried
  // A seek can put the player back to loading, which is no reason to change what is on.
  const next = (ready || own.now) && state.status === 'ready'
    ? chooseSubtitle({ tracks, failed, loading: query.isLoading, current, picked: own.now ? own.choice : undefined, saved: own.choice, enabled: preferences.subtitlesEnabled, preferred: preferences.preferredSubtitleLanguage, audio })
    : { id: current, missing: told }
  const selected = tracks.find(track => track.id === next.id) ?? null
  const { cues, failed: broken } = useSubtitleTrack(selected ?? undefined)
  if (progress.file !== file || current !== next.id || told !== next.missing || broken && selected && !failed.includes(selected.id)) {
    setProgress({ file, current: next.id, told: next.missing, failed: broken && selected && !failed.includes(selected.id) ? [...failed, selected.id] : failed })
  }
  const { missing } = next
  useEffect(() => {
    if (missing) toast({ title: missing === 'und' ? "Couldn't load those subtitles" : `Couldn't load ${languageName(missing)} subtitles` })
  }, [missing])

  const syncKey = selected && shortHash(JSON.stringify([video, source, selected.id]))
  const sync = (syncKey ? preferences.subtitleSync[syncKey] : undefined) ?? preferences.subtitleDelay
  const at = time - sync
  return {
    tracks, selected, failed, pictures, sync,
    /** Something was picked for this title. */
    chosen: Boolean(own.choice),
    loading: query.isLoading,
    /** Null when addons answered. */
    onRetry: query.isError ? () => void query.refetch() : null,
    cues,
    text: [...new Set(cues.filter(cue => at >= cue.start && at < cue.end).map(cue => cue.text))].slice(0, mostLines).join('\n'),
    select(id: string | null) {
      const track = tracks.find(item => item.id === id)
      const value: SubtitleChoice = { id: track?.id ?? null, language: track?.language ?? null, kind: track?.kind }
      setOwn({ owner, choice: value, now: true })
      // Pressing one that failed tries it again.
      setProgress({ file, current, told: null, failed: failed.filter(item => item !== id) })
      saveSubtitleChoice(target, value)
      onChange({ subtitlesEnabled: Boolean(track), ...(track && track.language !== 'und' ? { preferredSubtitleLanguage: track.language } : {}) })
    },
    /** The language asked for when no track was picked, as for another source. */
    wanting: own.now && own.choice?.id === '' ? own.choice.language : null,
    /** Asks for a language that isn't in this file, and returns the way back. */
    want(choice: SubtitleChoice) {
      const before = own.choice, set = (next: SubtitleChoice | undefined, now: boolean) => {
        setOwn({ owner, choice: next, now })
        if (next) saveSubtitleChoice(target, next)
        else clearSubtitleChoice(target)
      }
      set(choice, true)
      return () => set(before, own.now)
    },
    move(seconds: number) {
      if (!syncKey) return
      const usual = preferences.subtitleDelay
      const moved = seconds === usual ? usual : Math.max(-furthest, Math.min(furthest, Math.round(seconds * 10) / 10))
      const others = Object.entries(preferences.subtitleSync).filter(([key]) => key !== syncKey).slice(1 - remembered)
      onChange({ subtitleSync: Object.fromEntries(moved === usual ? others : [...others, [syncKey, moved]]) })
    },
    forget() {
      clearSubtitleChoice(target)
      setOwn({ owner, now: false })
      setProgress({ file, ...untried })
    },
  }
}
