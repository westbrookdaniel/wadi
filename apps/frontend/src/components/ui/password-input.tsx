import { useEffect, useRef, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Input } from './input'

/** Set `masked` while the form is being sent, so it is a password field again when it goes. */
export function PasswordInput({ className, masked = false, ...props }: Omit<React.ComponentProps<'input'>, 'type' | 'ref'> & { masked?: boolean }) {
  const [shown, setShown] = useState(false), input = useRef<HTMLInputElement>(null), caret = useRef<[number, number] | null>(null)
  // Changing the type sends the caret to the start, a moment after the click.
  useEffect(() => {
    const frame = requestAnimationFrame(() => { if (caret.current && document.activeElement === input.current) input.current?.setSelectionRange(...caret.current) })
    return () => cancelAnimationFrame(frame)
  }, [shown])
  const Icon = shown ? EyeOff : Eye
  return <div className="relative">
    <Input {...props} ref={input} type={shown && !masked ? 'text' : 'password'} autoCapitalize="none" autoCorrect="off" spellCheck={false} className={cn('pr-12', className)} />
    <button type="button" aria-label="Show password" aria-pressed={shown} aria-controls={props.id} tabIndex={props.tabIndex}
      className="absolute top-1/2 right-0 grid size-12 max-h-[max(100%,44px)] -translate-y-1/2 cursor-pointer place-items-center rounded-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      // Keeps the focus, and a phone's keyboard, where it is.
      onMouseDown={event => event.preventDefault()}
      onClick={() => { caret.current = [input.current?.selectionStart ?? 0, input.current?.selectionEnd ?? 0]; setShown(!shown) }}><Icon className="size-5" aria-hidden="true" /></button>
  </div>
}
