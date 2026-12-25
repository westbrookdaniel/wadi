import * as React from "react"
import { Dialog as DialogPrimitive } from "radix-ui"

import { useSwipeAway } from "@/hooks/use-swipe-away"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/30 duration-100 supports-backdrop-filter:backdrop-blur-sm data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

/** Its own scrolling wins over dragging when it is too tall to fit; the handle always drags. */
const sheetPanel = 'top-auto bottom-0 left-0 max-w-none translate-x-0 translate-y-0 touch-pan-y overscroll-contain rounded-t-[22px] rounded-b-none pb-[max(1.5rem,env(safe-area-inset-bottom))] text-base select-none sm:max-w-none duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] data-closed:duration-200 data-open:fade-in-100 data-open:zoom-in-100 data-open:slide-in-from-bottom data-closed:fade-out-100 data-closed:zoom-out-100 data-closed:slide-out-to-bottom motion-reduce:data-open:slide-in-from-bottom-0 motion-reduce:data-open:fade-in-0 motion-reduce:data-closed:slide-out-to-bottom-0 motion-reduce:data-closed:fade-out-0'

/** A finger can only drag what the browser does not scroll, which turning the phone or new contents can change. */
function dragOrScroll(sheet: HTMLElement) {
  const check = () => { sheet.style.touchAction = sheet.scrollHeight > sheet.clientHeight ? '' : 'none' }
  const size = new ResizeObserver(check), contents = new MutationObserver(check)
  size.observe(sheet)
  contents.observe(sheet, { childList: true, subtree: true })
  return () => { size.disconnect(); contents.disconnect(); sheet.style.touchAction = '' }
}

function DialogContent({
  className,
  children,
  sheet = false,
  showCloseButton = !sheet,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
  /** Sits on the bottom edge of a phone, slides in and out, and can be dragged down to close. */
  sheet?: boolean
}) {
  const close = React.useRef<HTMLButtonElement>(null)
  // On the handle, which only a sheet has: Radix keeps the ref its panel opened with, also when that changes.
  const handle = React.useCallback((button: HTMLButtonElement) => {
    close.current = button
    const stop = dragOrScroll(button.closest<HTMLElement>('[data-slot="dialog-content"]')!)
    return () => { close.current = null; stop() }
  }, [])
  // The closing animation adds to where it was let go, so it carries on from there.
  const swipe = useSwipeAway({ far: 110, onAway: () => close.current?.click() })
  return (
    <DialogPortal>
      <DialogOverlay className={sheet ? 'duration-300 data-closed:duration-200' : undefined} />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        {...(sheet ? { ...swipe, 'data-sheet': '' } : undefined)}
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid grid-cols-1 w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 max-h-[calc(100dvh-2rem)] overflow-y-auto gap-5 rounded-xl border border-border bg-popover p-6 text-sm text-popover-foreground shadow-xl duration-100 outline-none sm:max-w-md data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          sheet && sheetPanel,
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close data-slot="dialog-close" asChild>
            <Button
              variant="ghost"
              className="absolute top-3 right-3 text-muted-foreground"
              size="icon-sm"
            >
              <XIcon
              />
              <span className="sr-only">Close</span>
            </Button>
          </DialogPrimitive.Close>
        )}
        {/* Drawn first but last in order, like the other close button, so focus starts on the first choice. */}
        {sheet ? <DialogPrimitive.Close ref={handle} data-slot="dialog-handle" aria-label="Close" className="sticky order-first -top-6 z-10 -mx-6 -mt-6 -mb-3 grid h-8 touch-none place-items-center bg-popover outline-none before:h-1 before:w-9 before:rounded-full before:bg-foreground/20 focus-visible:before:bg-ring" /> : null}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

/**
 * For a dialog opened from code, without a DialogTrigger inside it. Radix only returns focus to a
 * trigger, so this one remembers what had focus and gives it back. `onCloseAutoFocus` is for when that is gone.
 */
function ReturnFocusDialogContent(props: React.ComponentProps<typeof DialogContent>) {
  const opener = React.useRef<Element | null>(null)
  return <DialogContent {...props}
    onOpenAutoFocus={event => { opener.current = document.activeElement; props.onOpenAutoFocus?.(event) }}
    onCloseAutoFocus={event => {
      const element = opener.current
      // Another panel took its place, and the focus is already there.
      if (document.activeElement?.closest('[role="dialog"][data-state="open"]')) { event.preventDefault(); return }
      if (!(element instanceof HTMLElement) || !element.isConnected || element === document.body) { props.onCloseAutoFocus?.(event); return }
      event.preventDefault()
      element.focus()
    }} />
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 pr-8", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">Close</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "text-lg leading-tight font-medium tracking-tight",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  ReturnFocusDialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
}
