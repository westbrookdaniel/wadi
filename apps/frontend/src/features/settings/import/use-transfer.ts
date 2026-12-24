import { useEffect, useEffectEvent, useRef, useState, type ComponentType } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { markLibraryChanged } from '@/api/known-titles'
import { problemText, sendAddons, type FailedAddon, type Progress } from './send-import'

export const wideButton = 'h-[50px] w-full rounded-xl text-base font-semibold'
export type Icon = ComponentType<{ className?: string; 'aria-hidden'?: 'true' }>
/** `quiet` ones are sent along without being counted. */
export type Plan<P extends string> = Record<P, readonly object[]>
export type Parts<P extends string> = readonly (readonly [part: P, label: string, icon: Icon])[]
export const counted = (items: readonly object[]) => items.filter(item => !('quiet' in item)).length

/** Sends a plan part by part, and stops when the dialog goes. `again` says what to send once more when an addon answered after all. */
export function useSending<P extends string, T extends Plan<P>, N extends Progress<P>>(parts: Parts<P>, send: (part: P, plan: T, now: N, signal: AbortSignal) => Promise<N>, onBusy: (busy: boolean) => void, again?: (now: N) => N) {
  const client = useQueryClient(), stop = useRef<AbortController | null>(null)
  const latest = useRef<{ plan: T; progress: N } | null>(null)
  const [job, showJob] = useState<{ plan: T; progress: N } | null>(null), [problem, setProblem] = useState<string | null>(null), [retrying, setRetrying] = useState<string[]>([])
  useEffect(() => () => stop.current?.abort(), [])
  const setJob = (next: { plan: T; progress: N }) => { latest.current = next; showJob(next) }
  const refresh = () => { markLibraryChanged(); void client.invalidateQueries() }

  const run = async (plan: T, from: N) => {
    stop.current?.abort()
    const { signal } = stop.current = new AbortController()
    setJob({ plan, progress: from }); setProblem(null); onBusy(true)
    try {
      let now = from
      for (const [part] of parts) while (now.sent[part] < plan[part].length) {
        now = await send(part, plan, now, signal)
        signal.throwIfAborted()
        setJob({ plan, progress: now })
      }
    } catch (error) { if (!signal.aborted) setProblem(problemText(error)) }
    // Another one took over.
    if (stop.current.signal === signal) { onBusy(false); refresh() }
  }
  const retry = async ({ addon }: FailedAddon) => {
    setRetrying(urls => [...urls, addon.url])
    const [failed] = await sendAddons([addon], AbortSignal.timeout(30_000)).catch((error: unknown) => [{ addon, error: problemText(error) }])
    const { plan, progress } = latest.current!, left = progress.failed.flatMap(item => item.addon.url === addon.url ? failed ?? [] : item)
    const now = { ...progress, failed: left, missed: { ...progress.missed, addons: left.length } }
    setJob({ plan, progress: now })
    setRetrying(urls => urls.filter(url => url !== addon.url))
    if (failed) return
    if (again && !stop.current?.signal.aborted) void run(plan, again(now))
    else refresh()
  }
  return { job, problem, retrying, retry, start: (plan: T, progress: N) => void run(plan, progress), resume: () => { if (job) void run(job.plan, job.progress) } }
}

/** Takes files let go anywhere in the window. Beside the dialog, or later on, one would open in place of Wadi. */
export function useFileDrop(onFile?: (file: File | undefined) => void) {
  const [over, setOver] = useState(false), wanted = Boolean(onFile)
  const dropped = useEffectEvent((file: File | undefined) => onFile?.(file))
  useEffect(() => {
    const events = new AbortController(), on = (type: 'dragover' | 'dragleave' | 'drop', run: (event: DragEvent, data: DataTransfer) => void) => window.addEventListener(type, event => { if (event.dataTransfer?.types.includes('Files')) run(event, event.dataTransfer) }, events)
    on('dragover', (event, data) => { event.preventDefault(); if (wanted) setOver(true); else data.dropEffect = 'none' })
    on('dragleave', event => { if (!event.relatedTarget) setOver(false) })
    on('drop', (event, data) => { event.preventDefault(); setOver(false); dropped(data.files[0]) })
    return () => events.abort()
  }, [wanted])
  return over
}
