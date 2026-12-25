import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'

import { EmptyState } from '@/components/status'
import { Button } from '@/components/ui/button'
import { retryPages } from '@/lib/lazy-page'
import { appBackground } from '@/lib/styles'
import { cn } from '@/lib/utils'

/** In place of a page that crashed. What went wrong is for the console, not for viewers. */
export function CrashedPage({ reset }: { reset: () => void }) {
  const router = useRouter(), client = useQueryClient()
  const again = () => {
    retryPages()
    // It may have crashed on an answer, which would be used again.
    client.removeQueries({ type: 'inactive' })
    void router.invalidate()
    reset()
  }
  return <div role="alert"><EmptyState title="Something went wrong" action={<div className="mt-2 flex flex-wrap justify-center gap-2.5">
    <Button onClick={again}>Try again</Button>
    <Button variant="secondary" onClick={() => void router.navigate({ to: '/home' }).then(reset)}>Go to Home</Button>
  </div>} /></div>
}

/** The same where the app's frame could not be drawn either. */
export function CrashedApp({ reset }: { reset: () => void }) {
  return <main className={cn('grid min-h-svh content-center', appBackground)}><CrashedPage reset={reset} /></main>
}
