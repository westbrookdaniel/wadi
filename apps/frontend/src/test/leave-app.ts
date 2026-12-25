import { cleanup } from '@testing-library/react'
import { router } from '@/router'

const { startTransition } = router

/** Takes the app off the page. While shown it replaces this part of the router, and what it leaves there waits for a page that is gone. */
export function leaveApp() {
  cleanup()
  router.startTransition = startTransition
}
