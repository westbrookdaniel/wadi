import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import { useIsPhone } from '@/hooks/use-media-query'
import { pageZoom } from '@/lib/look'

/**
 * Two panels in one place: `over` slides in on top of `under`, which stays as it was left, scrolled and all. Opening
 * moves the focus into `over`, closing gives it back to whatever `returnTo` finds.
 */
export function Slide({ open, under, over, returnTo }: { open: boolean; under: ReactNode; over: ReactNode; returnTo: (under: HTMLElement) => HTMLElement | null | undefined }) {
  const phone = useIsPhone(), [gone, setGone] = useState(!open)
  const frame = useRef<HTMLDivElement>(null), below = useRef<HTMLDivElement>(null), above = useRef<HTMLDivElement>(null)
  if (open && gone) setGone(false)
  // It has to be there until it has slid out.
  useEffect(() => { if (!open) { const timer = setTimeout(() => setGone(true), 260); return () => clearTimeout(timer) } }, [open])

  const was = useRef<boolean>(undefined), scrolled = useRef<number>(undefined), back = useRef(returnTo)
  useEffect(() => { back.current = returnTo })
  useLayoutEffect(() => {
    if (was.current === open || !frame.current || !below.current || !above.current) return
    const first = was.current === undefined
    was.current = open
    // On a phone the page is what scrolls, and the panels differ in length. The one that leaves stays where it was on screen meanwhile.
    const from = window.scrollY, to = !phone ? from : open ? from + Math.min(0, frame.current.getBoundingClientRect().top) : scrolled.current ?? from
    // Which of them the page is as long as. Changed only now: a page that had become shorter would already have lost its place.
    frame.current.toggleAttribute('data-over', open)
    if (first) return
    scrolled.current = open ? from : undefined
    ;(open ? below : above).current!.style.top = phone ? `${(to - from) / pageZoom()}px` : ''
    ;(open ? above : below).current!.style.top = ''
    if (to !== from) window.scrollTo({ top: to, behavior: 'instant' })
    const target = open ? above.current.querySelector('button') : back.current(below.current)
    target?.focus({ preventScroll: true })
  }, [open, phone])
  return (
    <div ref={frame} className="title-slide" data-open={open || undefined}>
      <div ref={below} className="title-pane" inert={open}>{under}</div>
      <div ref={above} className="title-pane title-pane-over" inert={!open}>{gone && !open ? null : over}</div>
    </div>
  )
}
