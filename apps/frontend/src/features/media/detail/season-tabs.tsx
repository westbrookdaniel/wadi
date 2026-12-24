import { Tabs } from 'radix-ui'
import { useLayoutEffect, useRef, type ReactNode } from 'react'

import { parseSeasonValue, seasonLabel } from './episode-labels'
import { seasonToSearchParam } from './series-url-state'

/** Seasons side by side, scrolled so that the chosen one is in view. One season needs no choosing. */
export function SeasonTabs({ seasons, season, onSeason, children }: { seasons: Array<number | null>; season: number | null; onSeason: (season: number | null) => void; children: ReactNode }) {
  const list = useRef<HTMLDivElement>(null), settled = useRef(false)
  useLayoutEffect(() => {
    const row = list.current, tab = row?.querySelector<HTMLElement>('[data-state="active"]')
    if (!row || !tab) return
    // Only sideways: scrollIntoView could move the page as well.
    const left = tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2, still = !settled.current || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    row.scrollTo?.({ left, behavior: still ? 'instant' : 'smooth' })
    settled.current = true
  }, [season, seasons.length])
  if (seasons.length < 2) return <><h2 className="title-side-heading">{season === null ? 'Episodes' : seasonLabel(season)}</h2>{children}</>
  return (
    <Tabs.Root className="contents" value={seasonToSearchParam(season)} onValueChange={value => onSeason(parseSeasonValue(value))}>
      <Tabs.List ref={list} aria-label="Seasons" className="season-tabs">
        {seasons.map(item => <Tabs.Trigger key={seasonToSearchParam(item)} value={seasonToSearchParam(item)}>{seasonLabel(item)}</Tabs.Trigger>)}
      </Tabs.List>
      <Tabs.Content key={seasonToSearchParam(season)} value={seasonToSearchParam(season)} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">{children}</Tabs.Content>
    </Tabs.Root>
  )
}
