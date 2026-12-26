import * as React from "react"
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

/** The second half of a double click lands on a sheet that has only just opened. It must not close it or press anything. */
const DOUBLE_CLICK_MS = 500
const JustOpened = React.createContext<() => boolean>(() => false)

function Sheet({ open = false, onOpenChange, ...props }: SheetPrimitive.Root.Props) {
  const openedAt = React.useRef(Number.NEGATIVE_INFINITY)
  React.useLayoutEffect(() => {
    if (open) openedAt.current = performance.now()
  }, [open])
  const justOpened = React.useCallback(() => performance.now() - openedAt.current < DOUBLE_CLICK_MS, [])

  return (
    <JustOpened value={justOpened}>
      <SheetPrimitive.Root
        data-slot="sheet"
        open={open}
        onOpenChange={(next, details) => {
          if (!next && details.reason === "outside-press" && justOpened()) details.cancel()
          else onOpenChange?.(next, details)
        }}
        {...props}
      />
    </JustOpened>
  )
}

function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SheetClose({ ...props }: SheetPrimitive.Close.Props) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

function SheetPortal({ ...props }: SheetPrimitive.Portal.Props) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />
}

function SheetOverlay({ className, ...props }: SheetPrimitive.Backdrop.Props) {
  return (
    <SheetPrimitive.Backdrop
      data-slot="sheet-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-foreground/40 transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0",
        className
      )}
      {...props}
    />
  )
}

const sheetVariants = cva(
  "fixed z-50 flex flex-col gap-4 overflow-y-auto overscroll-contain border-foreground bg-popover text-(length:--read) leading-[1.4] font-[450] tracking-[-0.012em] text-popover-foreground transition duration-200 ease-out outline-none data-ending-style:opacity-0 data-starting-style:opacity-0",
  {
    variants: {
      side: {
        /** From the right on a wide screen, and from the bottom on a phone. */
        auto: "max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[92dvh] max-md:border-t-8 max-md:px-gutter max-md:pt-6 max-md:pb-[max(1.125rem,env(safe-area-inset-bottom))] md:inset-y-0 md:right-0 md:w-[31.25rem] md:border-l-8 md:px-9 md:pt-8 md:pb-9 motion-safe:max-md:data-ending-style:translate-y-6 motion-safe:max-md:data-starting-style:translate-y-6 motion-safe:md:data-ending-style:translate-x-6 motion-safe:md:data-starting-style:translate-x-6",
        right:
          "inset-y-0 right-0 w-[31.25rem] max-w-full border-l-8 px-9 pt-8 pb-9 motion-safe:data-ending-style:translate-x-6 motion-safe:data-starting-style:translate-x-6",
        bottom:
          "inset-x-0 bottom-0 max-h-[92dvh] border-t-8 px-gutter pt-6 pb-[max(1.125rem,env(safe-area-inset-bottom))] motion-safe:data-ending-style:translate-y-6 motion-safe:data-starting-style:translate-y-6",
      },
    },
    defaultVariants: {
      side: "auto",
    },
  }
)

function SheetContent({
  className,
  children,
  side = "auto",
  showCloseButton = false,
  ...props
}: SheetPrimitive.Popup.Props &
  VariantProps<typeof sheetVariants> & {
    showCloseButton?: boolean
  }) {
  const justOpened = React.use(JustOpened)
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Popup
        data-slot="sheet-content"
        data-side={side}
        className={cn(sheetVariants({ side }), className)}
        onClickCapture={(event) => {
          if (!justOpened()) return
          event.preventDefault()
          event.stopPropagation()
        }}
        {...props}
      >
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close
            data-slot="sheet-close"
            render={
              <Button
                variant="ghost"
                className="absolute top-3 right-3"
                size="icon-sm"
              />
            }
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Popup>
    </SheetPortal>
  )
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-4", className)}
      {...props}
    />
  )
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col items-center gap-1.5 pt-5 *:data-[size=go]:w-full *:data-[size=go]:justify-center", className)}
      {...props}
    />
  )
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("text-headline text-balance md:text-[2.75rem]", className)}
      {...props}
    />
  )
}

function SheetDescription({
  className,
  ...props
}: SheetPrimitive.Description.Props) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-pretty", className)}
      {...props}
    />
  )
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
