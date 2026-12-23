import { useEffect, useState, useSyncExternalStore } from 'react'
import { dismissSettingActions, dismissToast, toast } from '@/components/ui/toast-context'
import { useAppStore } from '@/store/app-store'

/** Wait this long after the last movement of a slider or key press. */
export const TYPING_DELAY = 500
/** Never hold up a profile switch or sign-out for longer than this. */
const FLUSH_LIMIT = 4000
// Savers with a change on its way, by document, so the next page to open the same document continues from it.
const unsaved = new Map<string, Autosave<unknown>>()

/** Finish every waiting save. Await this before changing profile or signing out. */
export async function flushAutosaves() {
  await Promise.race([Promise.all([...unsaved.values()].map(saver => saver.flush())), new Promise(resolve => setTimeout(resolve, FLUSH_LIMIT))])
}
if (typeof window !== 'undefined') {
  const leave = () => { for (const saver of unsaved.values()) saver.leave() }
  window.addEventListener('pagehide', leave)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') leave() })
}
/** Which profile is open, and since which sign-in. */
const session = () => { const { authRevision, activeProfileId } = useAppStore.getState(); return `${authRevision}:${activeProfileId}` }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Save-on-change for one value. Shows the change at once and sends one request at a time, always the
 * newest value, so responses cannot arrive out of order. If the newest value cannot be saved it goes back
 * to the last one the server accepted. It outlives the page, so leaving never drops a change: `save` must
 * be bound to the profile it was made for.
 */
export class Autosave<T> {
  private draft: { value: T } | null = null
  private undo: { key: string; value: T } | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private running: Promise<void> | null = null
  private title = 'Saved'
  private sent: { value: T } | null = null
  private notice = 0
  private madeIn = session()
  private listeners = new Set<() => void>()
  private revision = useAppStore.getState().authRevision
  private confirmed: T
  private save: (value: T) => Promise<T>
  private id: string
  constructor(id: string, confirmed: T, save: (value: T) => Promise<T>) { this.id = id; this.confirmed = confirmed; this.save = save }

  get = () => this.draft ? this.draft.value : this.confirmed
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private emit() { for (const listener of this.listeners) listener() }

  /** Take newer data from the server, unless a change is still on its way there. Undo would take that back too, so it goes. */
  rebase(value: T) {
    if (this.draft || same(this.confirmed, value)) return
    this.confirmed = value; dismissToast(this.notice); this.emit()
  }
  /** `key` names the control: repeated edits to one control undo together. */
  change = (key: string, update: (current: T) => T, delay = 0, title = 'Saved') => {
    const before = this.get(), value = update(before)
    if (same(before, value)) return
    dismissSettingActions()
    if (this.undo?.key !== key) this.undo = { key, value: before }
    this.title = title; this.madeIn = session()
    this.draft = { value }
    unsaved.set(this.id, this as Autosave<unknown>)
    this.emit()
    clearTimeout(this.timer)
    if (delay) this.timer = setTimeout(() => void this.flush(), delay)
    else void this.flush()
  }
  flush(): Promise<void> {
    clearTimeout(this.timer)
    this.running ??= this.run().finally(() => { this.running = null })
    return this.running
  }
  /** The page may be closing, so a change queued behind another save cannot wait its turn. If the page stays, it is sent again then. */
  leave() {
    if (!this.running) return void this.flush()
    if (!this.draft || this.draft === this.sent || this.revision !== useAppStore.getState().authRevision) return
    this.sent = this.draft
    void this.save(this.draft.value).catch(() => {})
  }
  private async run() {
    while (this.draft) {
      // Another account has signed in on this device since.
      if (this.revision !== useAppStore.getState().authRevision) { this.failed(); break }
      const sent = this.sent = this.draft
      try {
        this.confirmed = await this.save(sent.value)
        if (this.draft !== sent) continue
        const undo = this.undo, undone = this.title === 'Undone'
        this.draft = this.undo = null
        // Undo belongs to the profile it was made in.
        if (this.madeIn === session()) this.notice = toast({ title: this.title, kind: 'setting', action: undo ? { label: undone ? 'Redo' : 'Undo', onClick: () => this.change('undo', () => undo.value, 0, undone ? 'Saved' : 'Undone') } : undefined })
      } catch {
        // A newer change includes this one, so let that decide.
        if (this.draft !== sent) continue
        this.failed(() => this.change('retry', () => sent.value))
      }
    }
    this.sent = null
    if (unsaved.get(this.id) === this) unsaved.delete(this.id)
    this.emit()
  }
  private failed(retry?: () => void) {
    this.draft = this.undo = null
    const here = retry && this.madeIn === session()
    this.notice = toast({ title: here ? 'Couldn’t save that, so it’s back to how it was.' : 'Couldn’t save your last settings change.', tone: 'error', kind: 'setting', action: here ? { label: 'Try again', onClick: retry } : undefined })
  }
}

/** `id` names the document, including the profile it belongs to. Remount to change it. */
export function useAutosave<T>(id: string, saved: T, save: (value: T) => Promise<T>) {
  // The same id always holds the same kind of value.
  const [saver] = useState(() => unsaved.get(id) as Autosave<T> | undefined ?? new Autosave(id, saved, save))
  useEffect(() => saver.rebase(saved), [saver, saved])
  useEffect(() => () => { void saver.flush() }, [saver])
  const value = useSyncExternalStore(saver.subscribe, saver.get, saver.get)
  return { value, change: saver.change }
}
