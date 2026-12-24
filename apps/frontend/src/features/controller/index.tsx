import { useEffect, useState, type ComponentType } from 'react'

const anyPressed = (pad: Gamepad) => pad.buttons.some(button => button.pressed)

/** Waits for a controller. Everything else is only downloaded once there is one. */
export function Controller() {
  const [loaded, setLoaded] = useState<{ Engine: ComponentType<{ awake: boolean }>; awake: boolean }>()
  useEffect(() => {
    let done = false
    const load = async (awake: boolean) => {
      if (done) return
      done = true
      try { const { Engine } = await import('./engine-view'); setLoaded({ Engine, awake }) } catch { done = false }
    }
    // Browsers announce a controller with its first press.
    const connected = ({ gamepad }: GamepadEvent) => { if (gamepad.mapping === 'standard') void load(anyPressed(gamepad)) }
    window.addEventListener('gamepadconnected', connected)
    // A site that is shown inside another may not be allowed to ask.
    try { if (navigator.getGamepads?.().some(pad => pad?.mapping === 'standard')) void load(false) } catch { /* Then there is none. */ }
    return () => { done = true; window.removeEventListener('gamepadconnected', connected) }
  }, [])
  return loaded ? <loaded.Engine awake={loaded.awake} /> : null
}
