import { create } from 'zustand'

export type ToastInput = { title: string; action?: { label: string; onClick: () => void }; tone?: 'error'; /** Replaces the last message of its kind, so only the latest settings change offers Undo. */ kind?: 'setting' }
export type ToastItem = ToastInput & { id: number }

let nextId = 1
// Shared outside React so a save that finishes after its page or profile has gone can still report a failure.
export const useToastStore = create<{ items: ToastItem[] }>(() => ({ items: [] }))

export function dismissToast(id: number) {
  useToastStore.setState(state => ({ items: state.items.filter(item => item.id !== id) }))
}
/** Once another setting changes, the last one can no longer be undone on its own. */
export function dismissSettingActions() {
  useToastStore.setState(state => ({ items: state.items.filter(item => !(item.kind && item.action)) }))
}
export function toast(input: ToastInput) {
  if (input.kind && input.action) dismissSettingActions()
  const id = nextId++
  useToastStore.setState(({ items }) => {
    // More than three would cover the page on a phone. Plain news makes room first, and errors last.
    const extra = items.length < 3 ? undefined : items.find(item => !item.tone && !item.action) ?? items.find(item => !item.tone) ?? items[0]
    return { items: [...items.filter(item => item !== extra), { ...input, id }] }
  })
  return id
}
/** For settings that are stored immediately on this device. */
export function toastSaved(undo: () => void) {
  toast({ title: 'Saved', kind: 'setting', action: { label: 'Undo', onClick: () => { undo(); toast({ title: 'Undone' }) } } })
}

const api = { toast }
export function useToast() { return api }
