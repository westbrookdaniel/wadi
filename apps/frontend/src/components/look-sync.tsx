import { useEffect } from 'react'
import { desktopBridge } from '@/lib/desktop'
import { applySize, applyTheme, fitSize, sizes, sizesFor, themes } from '@/lib/look'
import { useDeviceStore } from '@/store/device-store'

/** Keeps the page in the chosen theme and size. The scripts in lib/look.ts have already done so before the first paint. */
export function LookSync() {
  const theme = useDeviceStore(state => state.theme), size = useDeviceStore(state => state.size)
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => { const background = applyTheme(theme, themes); void desktopBridge()?.setLook?.({ background }) }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
  useEffect(() => {
    // The desktop window has a zoom of its own, which changes everything in it by itself.
    const desktop = desktopBridge()
    if (desktop?.setLook) { document.documentElement.style.setProperty('--size', String(size / 100)); void desktop.setLook({ size }); return }
    // Menus and anything that measured itself look again after a resize.
    const apply = () => { if (applySize(fitSize(size, sizesFor(sizes)))) window.dispatchEvent(new Event('resize')) }
    apply()
    window.addEventListener('resize', apply)
    return () => window.removeEventListener('resize', apply)
  }, [size])
  useEffect(() => desktopBridge()?.onSizeStep?.(step => {
    const { size, setSize } = useDeviceStore.getState()
    setSize(step ? sizes[sizes.indexOf(size) + step] ?? size : 100)
  }), [])
  return null
}
