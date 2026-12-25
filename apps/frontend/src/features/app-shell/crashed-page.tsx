import { useRouter } from '@tanstack/react-router'

import { EmptyState } from '@/components/status'
import { Button } from '@/components/ui/button'
import { retryPages } from '@/lib/lazy-page'
import { appBackground } from '@/lib/styles'
import { cn } from '@/lib/utils'

/** In place of a page that crashed. What went wrong is for the console, not for viewers. */
export function CrashedPage({ reset }: { reset: () => void }) {
  const router = useRouter()
  return <div role="alert"><EmptyState title="Something went wrong" action={<div className="mt-2 flex flex-wrap justify-center gap-2.5">
    <Button onClick={() => { retryPages(); void router.invalidate(); reset() }}>Try again</Button>
    <Button variant="secondary" onClick={() => void router.navigate({ to: '/home' }).then(reset)}>Go to Home</Button>
  </div>} /></div>
}

/** The same where the app's frame could not be drawn either. */
export function CrashedApp({ reset }: { reset: () => void }) {
  return <main className={cn('grid min-h-svh content-center', appBackground)}><CrashedPage reset={reset} /></main>
}
