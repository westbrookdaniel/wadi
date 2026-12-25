import { useLayoutEffect } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogFooter, DialogHeader, DialogTitle, ReturnFocusDialogContent } from '@/components/ui/dialog'
import { useDiscardQuestion } from '@/lib/unsaved'

/** Asked by `discardThen`. The desktop app asks the same when its window closes. */
export function DiscardDialog() {
  const answer = useDiscardQuestion(state => state.answer)
  // Signing out takes the whole app with it, and what was asked about too.
  useLayoutEffect(() => () => useDiscardQuestion.getState().answer?.(false), [])
  return <Dialog open={Boolean(answer)} onOpenChange={open => { if (!open) answer?.(false) }}>
    <ReturnFocusDialogContent aria-describedby={undefined}>
      <DialogHeader><DialogTitle>Discard your changes?</DialogTitle></DialogHeader>
      <DialogFooter><Button variant="secondary" type="button" onClick={() => answer?.(false)}>Keep editing</Button><Button variant="destructive" type="button" onClick={() => answer?.(true)}>Discard</Button></DialogFooter>
    </ReturnFocusDialogContent>
  </Dialog>
}
