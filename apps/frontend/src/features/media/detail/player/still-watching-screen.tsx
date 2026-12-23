import { useId } from 'react'

import { Button } from '@/components/ui/button'

/** Takes the place of whatever would have started by itself. */
export function StillWatching({ next, back, onKeep, onBack }: { next: string; back: string; onKeep: () => void; onBack: () => void }) {
  const id = useId()
  const ring = 'focus:outline-2 focus:outline-offset-3 focus:outline-white focus:outline-solid'
  // Focusable, so that Escape still works after a click beside the buttons.
  return <div role="alertdialog" tabIndex={-1} aria-modal="true" aria-labelledby={`${id}title`} aria-describedby={`${id}next`} className="absolute inset-0 z-10 grid place-content-center justify-items-center gap-3 bg-black px-6 text-center text-white outline-none"
    onKeyDown={event => { if (event.key === 'Escape') onBack() }}>
    <h1 id={`${id}title`} className="text-2xl font-semibold tracking-tight">Are you still watching?</h1>
    <p id={`${id}next`} className="max-w-md text-sm leading-6 text-white/65">{next}</p>
    <div className="mt-3 flex flex-wrap justify-center gap-2.5">
      <Button autoFocus data-tv-default className={ring} onClick={onKeep}>Keep watching</Button>
      <Button variant="secondary" className={ring} onClick={onBack}>{back}</Button>
    </div>
  </div>
}
