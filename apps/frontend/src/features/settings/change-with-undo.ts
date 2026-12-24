import { toastSaved } from '@/components/ui/toast-context'

/** For what is kept on this device, where a change is saved at once and can always be taken back. */
export function changeWithUndo<T>(previous: T, next: T, apply: (value: T) => void) {
  if (previous === next) return
  apply(next)
  toastSaved(() => apply(previous))
}
