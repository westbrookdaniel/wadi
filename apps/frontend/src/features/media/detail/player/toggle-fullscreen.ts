import { toggleAppFullscreen } from '@/lib/keyboard'

export const toggleFullscreen = () => void toggleAppFullscreen().catch(() => {
  // An iPhone has fullscreen for videos only, in the system's own player.
  document.querySelector<HTMLVideoElement & { webkitEnterFullscreen?: () => void }>('.player-viewport > video')?.webkitEnterFullscreen?.()
})
