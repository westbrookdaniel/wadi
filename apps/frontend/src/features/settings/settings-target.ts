import { createContext, useContext, useEffect, useState, type RefObject } from 'react'
import { settingEntries, type SettingId } from './settings-index'

/** The setting a link or search result points at. `visit` changes on every navigation. */
export const SettingsTargetContext = createContext<{ id: SettingId; visit: string } | null>(null)
const parents = new Map(settingEntries.map(entry => [entry.id, entry.within]))
let reached = ''

/** Scrolls to this setting, focuses its control and marks it for a moment, once per visit. */
export function useReveal(ref: RefObject<HTMLElement | null>, id: SettingId) {
  const target = useContext(SettingsTargetContext)
  const mine = target && (target.id === id || parents.get(target.id) === id) ? target : null
  useEffect(() => {
    if (!mine || reached === mine.visit) return
    // After dialogs and TV navigation have placed their own first focus.
    const timer = window.setTimeout(() => {
      const exact = document.querySelector<HTMLElement>(`[data-setting="${mine.id}"]`)
      const element = exact ?? ref.current
      if (!element) return
      reached = mine.visit
      element.scrollIntoView({ block: 'center', behavior: 'instant' })
      // A control may still be loading its value.
      const focus = (tries: number) => {
        const control = element.querySelector<HTMLElement>('[aria-checked="true"]:not(:disabled), input:not(:disabled), button:not(:disabled), select:not(:disabled), a[href]')
        if (control) control.focus({ preventScroll: true })
        else if (tries && element.isConnected && element.querySelector(':disabled')) window.setTimeout(() => focus(tries - 1), 100)
      }
      focus(50)
      element.dataset.found = ''
      window.setTimeout(() => { delete element.dataset.found }, 1800)
    }, 80)
    return () => window.clearTimeout(timer)
  }, [mine, ref])
}

/** Open state for a dialog that opens itself when a link points at something inside it. */
export function useDialogFor(ids: readonly SettingId[]) {
  const target = useContext(SettingsTargetContext)
  const visit = target && ids.includes(target.id) ? target.visit : null
  const [open, setOpen] = useState(visit !== null)
  const [seen, setSeen] = useState(visit)
  if (visit !== seen) { setSeen(visit); if (visit !== null) setOpen(true) }
  return [open, setOpen] as const
}
