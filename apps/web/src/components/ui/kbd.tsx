import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const kbdVariants = cva(
  "pointer-events-none inline-flex w-fit items-center justify-center gap-1 rounded-sm font-sans select-none [&_svg:not([class*='size-'])]:size-3",
  {
    variants: {
      variant: {
        default: "h-5 min-w-5 border border-input px-1 text-xs font-medium text-muted-foreground",
        /** On a button that is filled. */
        "on-fill": "h-5 min-w-5 border border-primary-foreground/45 px-1 text-xs font-medium",
        /** The letter alone, where a frame would be one too many. */
        letter: "text-xs font-medium text-muted-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Kbd({ className, variant, ...props }: React.ComponentProps<"kbd"> & VariantProps<typeof kbdVariants>) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(kbdVariants({ variant }), className)}
      {...props}
    />
  )
}

function KbdGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <kbd
      data-slot="kbd-group"
      className={cn("inline-flex items-center gap-1", className)}
      {...props}
    />
  )
}

export { Kbd, KbdGroup }
