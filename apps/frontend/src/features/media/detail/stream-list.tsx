import { usePlaybackDefaults } from '@/store/use-playback-defaults'
import { useSourceRanking } from './use-source-ranking'
import { rankStreams } from './auto-pick'
import { useQuery } from '@tanstack/react-query'
import { LoaderCircle } from 'lucide-react'
import { useMemo, useState } from 'react'

import { addonsQuery } from '@/api/queries'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { bottomPagePadding, mutedText } from '@/lib/styles'
import { cn } from '@/lib/utils'

import { StreamListSkeleton } from './detail-skeleton'
import { getStreamUrl } from './stream-playback'
import type { PlaybackTarget, PlayableStream } from './types'

const FILTER_ALL = '__all__'
type StreamRow = {
  stream: PlayableStream
  index: number
  /** Follows the stream when later results reorder the list, so focus stays on it. */
  key: string
  sourceKey: string
  sourceLabel: string
}

export function StreamList({
  streams,
  target,
  isLoading,
  failed = 0,
  onPlay,
}: {
  target?: PlaybackTarget
  streams: PlayableStream[]
  isLoading: boolean
  /** Addons whose error is shown next to the list. */
  failed?: number
  onPlay: (stream: PlayableStream) => void
}) {
  const { settings } = usePlaybackDefaults()
  const context = useSourceRanking(target)
  const ranked = useMemo(() => rankStreams(streams, settings, context), [streams, settings, context])
  const recommendation = settings.enabled && !isLoading ? ranked.find(row => row.eligible) : undefined
  const orderedStreams = settings.enabled ? ranked.map(row => row.stream) : streams
  const addons = useQuery(addonsQuery())
  const sourceLabelsById = useMemo(() => {
    const map = new Map<string, string>()
    for (const addon of addons.data ?? []) {
      map.set(addon.id, addon.manifest.name ?? addon.source_url ?? addon.id)
    }
    return map
  }, [addons.data])
  const rows = useMemo<StreamRow[]>(() => {
    const seen = new Map<string, number>()
    return orderedStreams.map((stream, index) => {
      const id = [stream.addon_id, stream.url ?? stream.externalUrl ?? stream.infoHash, stream.title ?? stream.name].join('|')
      const copy = seen.get(id) ?? 0
      seen.set(id, copy + 1)
      return { ...normalizeStreamRow(stream, index, sourceLabelsById), key: `${id}|${copy}` }
    })
  }, [sourceLabelsById, orderedStreams])
  const [filterValue, setFilterValue] = useState<string>(FILTER_ALL)
  const filterOptions = useMemo(() => buildFilterOptions(rows), [rows])
  const activeFilterValue =
    filterValue === FILTER_ALL || filterOptions.some((option) => option.value === filterValue)
      ? filterValue
      : FILTER_ALL
  const filteredRows = useMemo(
    () =>
      activeFilterValue === FILTER_ALL
        ? rows
        : rows.filter((row) => row.sourceKey === activeFilterValue),
    [activeFilterValue, rows],
  )

  if (isLoading && !streams.length) {
    return <StreamListSkeleton />
  }

  if (!streams.length) {
    return <div className="grid gap-1 text-sm" role="status">
      <p className="font-medium">{failed ? 'No streams loaded' : 'No streams found'}</p>
      <p className={mutedText}>{failed ? 'Retry the addons below, or check them in Settings.' : 'Your addons have nothing for this title yet.'}</p>
    </div>
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="grid gap-2">
        <Select value={activeFilterValue} onValueChange={setFilterValue}>
          <SelectTrigger className="w-full justify-between rounded-lg border border-border bg-card/70 px-2.5 text-sm" aria-label="Source filter">
            <SelectValue placeholder="All sources" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={FILTER_ALL}>All sources</SelectItem>
            {filterOptions.map((source) => (
              <SelectItem key={source.value} value={source.value}>
                {source.label} ({source.count})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <p className="m-0 flex min-h-4 items-center gap-1.5 text-xs text-muted-foreground" role="status">
        <span>Showing {filteredRows.length} of {rows.length} streams</span>
        {/* Late results change this line, never the position of the list. */}
        {isLoading ? <><LoaderCircle className="size-3 animate-spin motion-reduce:animate-none" aria-hidden="true" /><span>Checking for more…</span></>
          : failed ? <span>· {failed} {failed === 1 ? 'addon' : 'addons'} failed</span>
          : settings.enabled && !recommendation ? <span>· No stream matches your auto-pick rules</span> : null}
      </p>
      {/* The inset leaves room for a focus ring, which the scrolling edge would cut off. */}
      <div className={cn("-mt-1 -ml-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pt-1 pr-1 pl-1 [scrollbar-width:thin]", bottomPagePadding)}>
          {filteredRows.map(({ stream, index, key, sourceLabel }, i) => (
            <button
              className="grid min-w-0 h-fit cursor-pointer content-between gap-1 rounded-lg border border-border bg-card/80 p-2.5 text-xs leading-relaxed text-left text-card-foreground hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none [&_small]:text-[0.76rem] [&_small]:text-primary [&_span]:text-muted-foreground"
              type="button"
              disabled={!getStreamUrl(stream)}
              key={key}
              data-tv-default={stream === recommendation?.stream || !recommendation && i === 0 ? '' : undefined}
              data-tv-focus-key={`stream:${stream.addon_id}:${stream.title ?? stream.name ?? index}`}
              onClick={() => onPlay(stream)}
            >
              {!getStreamUrl(stream) ? <strong>Unavailable</strong> : null}
              {stream === recommendation?.stream ? <span className="!text-primary text-xs font-medium">Recommended{recommendation.reasons.length ? ' · ' + recommendation.reasons.join(' · ') : ''}</span> : null}
              <p className="font-medium text-sm leading-snug whitespace-pre-line [overflow-wrap:anywhere]">{stream.title ?? stream.name ?? `Stream ${index + 1}`}</p>
              <p className="max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] text-sm leading-relaxed text-muted-foreground">{streamDetail(stream)}</p>
              <p className="text-sm text-muted-foreground max-w-full break-all">{sourceLabel}</p>
            </button>
          ))}
      </div>
    </div>
  )
}

function streamDetail(stream: PlayableStream) {
  const behaviorHints =
    stream.behaviorHints && typeof stream.behaviorHints === 'object'
      ? (stream.behaviorHints as Record<string, unknown>)
      : {}
  const parts = [
    stringValue(stream.quality),
    stringValue(behaviorHints.filename),
    stringValue(stream.description),
    stream.infoHash ? 'Torrent' : undefined,
  ].filter(Boolean)

  return parts.length ? parts.join(' • ') : stream.url ? 'Direct stream' : 'Addon stream'
}

function normalizeStreamRow(
  stream: PlayableStream,
  index: number,
  sourceLabelsById: Map<string, string>,
): Omit<StreamRow, 'key'> {
  const source = streamSource(stream, sourceLabelsById)

  return {
    stream,
    index,
    sourceKey: source.key,
    sourceLabel: source.label,
  }
}

function buildFilterOptions(rows: StreamRow[]) {
  const map = new Map<string, { label: string; count: number }>()
  for (const row of rows) {
    const value = row.sourceKey
    const label = row.sourceLabel
    const existing = map.get(value)
    if (existing) {
      existing.count += 1
    } else {
      map.set(value, { label, count: 1 })
    }
  }
  return Array.from(map.entries())
    .map(([value, data]) => ({ value, label: data.label, count: data.count }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

function streamSource(
  stream: PlayableStream,
  sourceLabelsById: Map<string, string>,
) {
  if (stream.addon_id) {
    return {
      key: `addon:${stream.addon_id}`,
      label: sourceLabelsById.get(stream.addon_id) ?? stream.addon_id,
    }
  }

  if (stream.url) {
    try {
      const hostname = new URL(stream.url).hostname
      return { key: `url:${hostname}`, label: hostname }
    } catch {
      // Ignore invalid URLs and fall through.
    }
  }

  if (stream.externalUrl) {
    try {
      const hostname = new URL(stream.externalUrl).hostname
      return { key: `external:${hostname}`, label: hostname }
    } catch {
      return { key: 'external:unknown', label: 'External stream' }
    }
  }

  return { key: 'unknown', label: 'Unknown source' }
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : undefined
}
