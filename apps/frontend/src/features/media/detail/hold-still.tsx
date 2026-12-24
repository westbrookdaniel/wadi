import { Component, createRef, type ReactNode } from 'react'

import { pageZoom } from '@/lib/look'
import { reallyMoved } from './really-moved'

type Place = { row: Element; top: number } | null

/**
 * Keeps the row someone is about to use where it is while late results change the list around it: the one under the
 * pointer once that has moved here, else the one with focus, else the first in view once they have scrolled. Only `rows` changing counts.
 */
export class HoldStill extends Component<{ rows: unknown; children: ReactNode }, object, Place> {
  private root = createRef<HTMLDivElement>()
  private space = createRef<HTMLDivElement>()
  private pointed = false

  getSnapshotBeforeUpdate(before: { rows: unknown }): Place {
    const root = this.root.current
    if (!root || before.rows === this.props.rows) return null
    const focused = document.activeElement
    const row = (this.pointed ? root.querySelector('[data-source]:hover') : null) ?? (focused?.matches('[data-source]') && root.contains(focused) ? focused : this.firstInView(root))
    return row && { row, top: row.getBoundingClientRect().top }
  }

  private firstInView(root: Element) {
    const scroller = scrollers(root).find(element => element.scrollTop > 0)
    if (!scroller) return null
    const edge = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top
    // On a phone the page may be scrolled without any of the list being out of sight.
    if (root.getBoundingClientRect().top >= edge) return null
    return [...root.querySelectorAll('[data-source]')].find(row => row.getBoundingClientRect().bottom > edge) ?? null
  }

  componentDidUpdate(_props: object, _state: object, place: Place) {
    const root = this.root.current, space = this.space.current
    if (!place || !root || !space || !root.contains(place.row)) return
    space.style.height = ''
    const moved = () => place.row.getBoundingClientRect().top - place.top
    const scroll = () => { for (const element of scrollers(root)) if (Math.abs(moved()) >= 1) element.scrollTop += moved() / (element === document.scrollingElement ? 1 : pageZoom()) }
    scroll()
    // At the end of a short list there is nothing left to scroll by.
    if (moved() >= 1) { space.style.height = `${moved() / pageZoom()}px`; scroll() }
  }

  render() {
    return <div ref={this.root} className="[overflow-anchor:none]" onPointerMove={event => { this.pointed ||= reallyMoved(event) }}>{this.props.children}<div ref={this.space} /></div>
  }
}

function scrollers(from: Element) {
  const found: Element[] = []
  for (let element = from.parentElement; element && element !== document.body; element = element.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(element).overflowY)) found.push(element)
  }
  // Never the page behind a panel that scrolls by itself.
  if (!found.length && document.scrollingElement) found.push(document.scrollingElement)
  return found
}
