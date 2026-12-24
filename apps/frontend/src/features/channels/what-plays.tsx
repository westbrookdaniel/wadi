import { ArrowLeft } from 'lucide-react'
import { useEffect, useRef } from 'react'

import { Artwork } from '@/components/artwork'
import { Button } from '@/components/ui/button'
import { pageZoom } from '@/lib/look'
import { cn } from '@/lib/utils'

import type { ChannelTitle } from './channels'

export type AddView = 'mix' | 'lists' | 'titles'
const TABS: Record<AddView, string> = { mix: 'Mix', lists: 'Lists', titles: 'Titles' }
export type FrameProps = { tab: AddView; tabs?: AddView[]; heading?: string; onTab: (tab: AddView) => void; onBack: () => void }

// Another tab is a page of its own, but whoever pressed it is still at the tabs.
let switched = false

/** A phone's keyboard covers what is fixed to the bottom of the page, so lift it by that much. */
function useAboveKeyboard() {
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const view = window.visualViewport
    if (!view) return
    const lift = () => { if (bar.current) bar.current.style.translate = `0 ${view.scale > 1.05 ? 0 : -Math.max(0, Math.round((window.innerHeight - view.height - view.offsetTop) / pageZoom()))}px` }
    lift(); view.addEventListener('resize', lift); view.addEventListener('scroll', lift)
    return () => { view.removeEventListener('resize', lift); view.removeEventListener('scroll', lift) }
  }, [])
  return bar
}

/** The full page where a channel, or one of its time slots, gets something to play. What to choose from is on the left, what there is on the right. */
export function WhatPlays({ tab, tabs = ['mix', 'lists', 'titles'], heading = 'What plays', onTab, onBack, side, action, children }: FrameProps & { side: React.ReactNode; action: React.ReactNode; children: React.ReactNode }) {
  const title = useRef<HTMLHeadingElement>(null), current = useRef<HTMLButtonElement>(null), bar = useAboveKeyboard()
  // Focus follows the page, without opening a phone's keyboard.
  useEffect(() => { window.scrollTo?.(0, 0); (switched ? current : title).current?.focus({ preventScroll: true }); setTimeout(() => { switched = false }) }, [])
  return <div className="what-plays grid min-h-svh grid-cols-[400px_minmax(0,1fr)] max-[1100px]:grid-cols-[320px_minmax(0,1fr)] max-[800px]:block max-[800px]:px-5 max-[800px]:pt-[max(1.25rem,env(safe-area-inset-top))] max-[800px]:pb-[calc(110px+env(safe-area-inset-bottom))]">
    <section aria-label={heading} className="flex flex-col bg-card/60 min-[801px]:sticky min-[801px]:top-0 min-[801px]:h-[calc(100svh-var(--covered,0px))] min-[801px]:overflow-y-auto min-[801px]:border-r min-[801px]:border-border min-[801px]:px-8 min-[801px]:pt-8 max-[1100px]:min-[801px]:px-5 max-[800px]:bg-transparent">
      <header className="mb-5 flex items-center gap-1.5">
        <Button type="button" variant="ghost" size="icon-lg" className="-ml-2.5 size-11 rounded-full" aria-label="Back to the channel" onClick={onBack}><ArrowLeft aria-hidden="true" /></Button>
        <h1 ref={title} tabIndex={-1} className="text-xl font-semibold tracking-tight outline-none">{heading}</h1>
      </header>
      <div role="group" aria-label="Kinds of things to add" className="mb-6 grid auto-cols-fr grid-flow-col gap-1 rounded-xl bg-foreground/5 p-1">{tabs.map(key => <button key={key} ref={key === tab ? current : undefined} type="button" aria-pressed={key === tab} onClick={() => { if (key !== tab) { switched = true; onTab(key) } }} className={cn('h-11 rounded-lg text-[15px] font-medium focus-visible:outline-2 focus-visible:outline-ring', key === tab ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground')}>{TABS[key]}</button>)}</div>
      {side}
      <div ref={bar} className="z-20 mt-auto bg-background max-[800px]:fixed max-[800px]:inset-x-0 max-[800px]:bottom-0 max-[800px]:px-5 max-[800px]:pt-3 max-[800px]:pb-[max(1rem,env(safe-area-inset-bottom))] min-[801px]:sticky min-[801px]:bottom-0 min-[801px]:bg-[color-mix(in_oklab,var(--card)_60%,var(--background))] min-[801px]:py-6">{action}</div>
    </section>
    <section aria-label="Titles" className="min-w-0 px-10 pt-8 pb-12 max-[1100px]:px-6 max-[800px]:px-0 max-[800px]:pt-6 max-[800px]:pb-0">{children}</section>
  </div>
}
export const actionButton = 'h-[52px] w-full rounded-xl text-base'

export const PosterGrid = ({ busy, ...props }: React.ComponentProps<'ul'> & { busy?: boolean }) => <ul {...props} aria-busy={busy} className={cn('grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-x-4 gap-y-[22px] transition-opacity max-[1100px]:grid-cols-[repeat(auto-fill,minmax(112px,1fr))] max-[800px]:grid-cols-[repeat(auto-fill,minmax(84px,1fr))] max-[800px]:gap-x-[11px] max-[800px]:gap-y-4', busy && 'opacity-50')} />
export const Poster = ({ title }: { title: ChannelTitle }) => <>
  <Artwork src={title.poster} fallback={title.background} className="aspect-[2/3] rounded-xl" />
  <span className="mt-2 block truncate text-sm font-medium">{title.name}</span><span className="block truncate text-[13px] text-muted-foreground">{title.releaseInfo ?? (title.type === 'movie' ? 'Film' : 'Series')}</span>
</>
