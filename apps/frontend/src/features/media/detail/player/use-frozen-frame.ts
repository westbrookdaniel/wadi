import { useCallback, useRef, type RefObject } from 'react'

const maxWidth = 1920

/** Holds the last picture on screen while the player swaps the media underneath it. */
export function useFrozenFrame(source: RefObject<HTMLVideoElement | HTMLCanvasElement | null>) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const capture = useCallback(() => {
    const media = source.current, canvas = canvasRef.current
    if (!media || !canvas) return
    const isVideo = media instanceof HTMLVideoElement
    const width = isVideo ? media.videoWidth : media.width
    const height = isVideo ? media.videoHeight : media.height
    // Nothing new to copy. Keep any picture already held, as in rapid seeks.
    if (!width || !height || isVideo && media.readyState < media.HAVE_CURRENT_DATA) return
    const scale = Math.min(1, maxWidth / width)
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    canvas.getContext('2d')?.drawImage(media, 0, 0, canvas.width, canvas.height)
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
