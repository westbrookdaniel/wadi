import { useQuery } from '@tanstack/react-query'

import { Artwork } from '@/components/artwork'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useDebouncedValue } from '@/hooks/use-debounced-value'

import { mixPhrase } from '../../../shared/mix.js'
import { mixQuery, newMix, newMixSource, wordsQuery, type MixSource } from './channels'
import { mixFromName } from './mix-rules'

const FEWEST = 6
/** Offers to fill a channel with what its name says. Says nothing about a name it does not understand, or cannot fill. */
export function MixSuggestion({ name, onUse }: { name: string; onUse: (source: MixSource) => void }) {
  const words = useQuery(wordsQuery()), typed = useDebouncedValue(name.trim(), 450)
  const rules = words.data && typed === name.trim() ? mixFromName(typed, words.data) : null, mix = rules && newMix(rules)
  const { data, error } = useQuery(mixQuery(mix && { mix, keep: [] }))
  const ready = data && !data.pending
  if (!mix || error || ready && data.titles.length < FEWEST) return null
  const titles = ready ? data.titles : [], [first, second, third] = titles, rest = titles.length - 3
  return <section aria-label={`Fill it with ${mixPhrase(mix)}`} className="mb-4 grid grid-cols-[206px_minmax(0,1fr)_auto] items-center gap-5 rounded-2xl bg-foreground/5 p-[18px] max-[800px]:grid-cols-1 max-[800px]:gap-4 max-[800px]:p-4">
    <div aria-hidden="true" className="grid grid-cols-4 gap-1.5">{Array.from({ length: 4 }, (_, index) => titles[index] ? <Artwork key={index} src={titles[index].poster} fallback={titles[index].background} className="aspect-[2/3] rounded-lg" /> : <Skeleton key={index} className="aspect-[2/3] rounded-lg" />)}</div>
    <div role="status" className="min-w-0"><h3 className="text-lg font-semibold [overflow-wrap:anywhere]">Fill it with {mixPhrase(mix)}</h3>
      <p className="mt-0.5 text-[15px] leading-[1.45] text-muted-foreground">{ready ? <>{first.name}, {second.name}, {third.name} and {rest} more. New ones join each week.</> : 'Finding titles…'}</p></div>
    <Button type="button" className="h-[46px] rounded-xl px-5 max-[800px]:h-[52px] max-[800px]:w-full max-[800px]:text-base" disabled={!ready} onClick={() => onUse(newMixSource(rules!, titles))}>Use this mix</Button>
  </section>
}
