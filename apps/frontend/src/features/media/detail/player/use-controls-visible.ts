import { useCallback, useEffect, useRef, useState } from 'react'

/** The controls go away a moment after the last sign of the viewer. */
export function useControlsVisible() {
  const [visible, setVisible] = useState(true)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const reveal = useCallback(() => {
    setVisible(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setVisible(false), 2800)
  }, [])
  const hide = useCallback(() => { clearTimeout(timer.current); setVisible(false) }, [])
  useEffect(() => () => clearTimeout(timer.current), [])
  return { visible, reveal, hide }
}
