import { useEffect, useRef, useState } from 'react'

import { dismissPick, restorePick } from '@/api/queries'
import type { MediaPreview } from '@/api/types'

const key = (media: MediaPreview) => `${media.type}:${media.id}`
const NOTICE_MS = 10_000

/** "Not for me", with Undo for a while afterwards. `held` keeps Undo in place while someone is using the hero. */
export function useDismissals(held: boolean) {
  const [gone, setGone] = useState<string[]>([])
  const [notice, setNotice] = useState<{ media: MediaPreview; position: number; failed?: boolean } | null>(null)
  // Undo waits for the dismissal it reverses, so the two cannot arrive the wrong way round.
  const saving = useRef<Promise<unknown>>(Promise.resolve())
  useEffect(() => {
    if (!notice || held) return
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS)
    return () => window.clearTimeout(timer)
  }, [held, notice])

  const restore = (media: MediaPreview) => setGone(current => current.filter(item => item !== key(media)))
  const queue = (media: MediaPreview, request: () => Promise<unknown>, undoLocally: () => void) => {
    saving.current = saving.current.then(request).catch(() => {
      undoLocally()
      setNotice({ media, position: 0, failed: true })
    })
  }
  return {
    notice,
    isGone: (media: MediaPreview) => gone.includes(key(media)),
    dismiss: (media: MediaPreview, position: number) => {
      if (gone.includes(key(media))) return
      setGone(current => [...current, key(media)])
      setNotice({ media, position })
      queue(media, () => dismissPick(media), () => restore(media))
    },
    undo: () => {
      if (!notice || notice.failed) return
      const { media } = notice
      restore(media)
      setNotice(null)
      queue(media, () => restorePick(media), () => setGone(current => [...current, key(media)]))
    },
  }
}
