import { useCallback, useEffect, useRef, useState } from 'react'

import { isShortcutBlocked } from '@/lib/keyboard'
import type { Buttons } from '@/features/controller/buttons'
import type { Channel } from './channels'

const DWELL_MS = 1000, LIST_MS = 4000

/**
 * Moving between channels while one plays. Passing a channel only moves the highlight;
 * nothing is asked of it until the viewer has stayed on it for a second. With `byHand` that is not enough,
 * because the channel opens in another app: it takes Enter or a tap.
 */
export function useChannelSurfing(channels: Channel[], tunedId: string, onTune: (id: string) => void, byHand = false) {
  const [target, setTarget] = useState<string | null>(null)
  const [listOpen, setListOpen] = useState(false)
  const [activity, setActivity] = useState(0)
  const digits = useRef<{ text: string; at: number }>({ text: '', at: 0 })
  const tune = useRef(onTune)
  useEffect(() => { tune.current = onTune })

  const settle = useCallback((id: string) => { setTarget(null); tune.current(id) }, [])
  useEffect(() => {
    if (!target || byHand) return
    const timer = window.setTimeout(() => settle(target), DWELL_MS)
    return () => window.clearTimeout(timer)
  }, [byHand, target, settle])
  useEffect(() => {
    if (!listOpen) return
    const timer = window.setTimeout(() => setListOpen(false), LIST_MS)
    return () => window.clearTimeout(timer)
  }, [listOpen, activity])

  const openList = useCallback(() => { setListOpen(true); setActivity(value => value + 1) }, [])
  const point = useCallback((id: string | undefined) => { openList(); if (id) setTarget(id === tunedId ? null : id) }, [openList, tunedId])

  useEffect(() => {
    // Ahead of the player's own keys: up and down change channel here, not the volume.
    const onKeyDown = (event: KeyboardEvent) => {
      if (isShortcutBlocked(event) || event.metaKey || event.ctrlKey || event.altKey || !channels.length) return
      const at = channels.findIndex(channel => channel.id === (target ?? tunedId))
      const step = { ArrowUp: -1, PageUp: -1, ArrowDown: 1, PageDown: 1 }[event.key]
      if (step) point(channels[(at + step + channels.length) % channels.length].id)
      // The highlighted channel has the focus there, so Enter on any other button is for that button.
      else if (event.key === 'Enter' && target && !(byHand && event.target instanceof Element && event.target.closest('button:not([data-highlighted])'))) settle(target)
      else if (event.key === 'Escape' && (byHand ? target : listOpen)) { setListOpen(false); setTarget(null) }
      else if (/^\d$/.test(event.key)) {
        digits.current = { text: (event.timeStamp - digits.current.at < 1200 ? digits.current.text : '') + event.key, at: event.timeStamp }
        const number = Number(digits.current.text)
        point(channels.find(channel => channel.number === number)?.id)
      } else return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [byHand, channels, listOpen, point, settle, target, tunedId])

  const stepBy = (by: number) => { const at = channels.findIndex(channel => channel.id === (target ?? tunedId)); if (channels.length) point(channels[(at + by + channels.length) % channels.length].id) }
  const closeList = () => { setListOpen(false); setTarget(null) }, choose = (id: string) => { setListOpen(false); settle(id) }
  /** For a controller. `up` and `down` always change channel while nothing else needs them. */
  const buttons: Buttons = {
    up: { label: 'Channel', run: () => stepBy(-1) }, down: { run: () => stepBy(1) },
    ...listOpen ? { a: { label: 'Watch', run: () => { if (target) choose(target); else closeList() } }, b: { label: 'Close', run: closeList } } : undefined,
  }

  return { buttons, highlighted: target ?? tunedId, listOpen, openList, closeList, choose }
}
