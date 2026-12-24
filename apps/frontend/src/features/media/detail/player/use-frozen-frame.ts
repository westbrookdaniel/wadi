import { useCallback, useRef, type RefObject } from 'react'

const maxWidth = 1920

/** Holds the last picture on screen while the player swaps the media underneath it. */
export function useFrozenFrame(source: RefObject<HTMLVideoElement | null>) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const capture = useCallback(() => {
    const video = source.current, canvas = canvasRef.current
    if (!video || !canvas) return
    const width = video.videoWidth, height = video.videoHeight
    // Nothing new to copy. Keep any picture already held, as in rapid seeks.
    if (!width || !height || video.readyState < video.HAVE_CURRENT_DATA) return
    const scale = Math.min(1, maxWidth / width)
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
    canvas.hidden = false
  }, [source])

  const clear = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas || canvas.hidden) return
    canvas.hidden = true
    canvas.width = canvas.height = 0
  }, [])

  return { canvasRef, capture, clear }
}
