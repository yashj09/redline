import { Dialog as SheetPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"

function Sheet({ ...props }: SheetPrimitive.Root.Props) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
}

function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SheetClose({ ...props }: SheetPrimitive.Close.Props) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

/** Comes from the right on a wide screen and from the bottom on a phone. */
function SheetContent({ className, children, ...props }: SheetPrimitive.Popup.Props) {
  return (
    <SheetPrimitive.Portal data-slot="sheet-portal">
      <SheetPrimitive.Backdrop
        data-slot="sheet-overlay"
        className="fixed inset-0 z-50 bg-foreground/40 transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0"
      />
      <SheetPrimitive.Popup
        data-slot="sheet-content"
        className={cn(
          "fixed z-50 flex flex-col gap-4 overflow-y-auto overscroll-contain border-foreground bg-popover text-(length:--read) leading-[1.4] font-[450] tracking-[-0.012em] text-popover-foreground transition duration-200 ease-out outline-none data-ending-style:opacity-0 data-starting-style:opacity-0",
          "max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[92dvh] max-md:border-t-8 max-md:px-gutter max-md:pt-6 max-md:pb-[max(1.125rem,env(safe-area-inset-bottom))] motion-safe:max-md:data-ending-style:translate-y-6 motion-safe:max-md:data-starting-style:translate-y-6",
          "md:inset-y-0 md:right-0 md:w-[31.25rem] md:border-l-8 md:px-9 md:pt-8 md:pb-9 motion-safe:md:data-ending-style:translate-x-6 motion-safe:md:data-starting-style:translate-x-6",
          className
        )}
        {...props}
      >
        {children}
      </SheetPrimitive.Popup>
    </SheetPrimitive.Portal>
  )
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="sheet-header" className={cn("flex flex-col gap-4", className)} {...props} />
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

function SheetDescription({ className, ...props }: SheetPrimitive.Description.Props) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-pretty", className)}
      {...props}
    />
  )
}

export { Sheet, SheetTrigger, SheetClose, SheetContent, SheetHeader, SheetFooter, SheetTitle, SheetDescription }
