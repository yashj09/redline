import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 cursor-pointer touch-manipulation items-center justify-center border-2 border-transparent text-base font-[650] tracking-[-0.01em] whitespace-nowrap transition-colors outline-none select-none focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-ring disabled:cursor-default disabled:text-muted-foreground aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-primary/85 disabled:bg-secondary",
        outline:
          "border-foreground bg-transparent hover:bg-primary hover:text-primary-foreground aria-expanded:bg-secondary disabled:border-border disabled:bg-transparent disabled:hover:text-muted-foreground",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/70",
        ghost: "hover:bg-secondary aria-expanded:bg-secondary",
        destructive:
          "border-brake text-brake hover:bg-brake hover:text-primary-foreground disabled:border-border",
        link: "text-current underline decoration-1 underline-offset-[0.25em] hover:decoration-2",
        /** One of the three big moves under the stage. */
        move: "transition-none flex-col items-start bg-background text-left font-bold tracking-[-0.028em] whitespace-normal hover:bg-secondary focus-visible:-outline-offset-6 disabled:hover:bg-background",
        /** The move the stage suggests next. */
        "move-lead":
          "transition-none flex-col items-start bg-primary text-left font-bold tracking-[-0.028em] whitespace-normal text-primary-foreground hover:bg-primary/85 focus-visible:-outline-offset-6 focus-visible:outline-[#8db4ff]",
      },
      size: {
        default: "h-11 gap-2 px-4",
        xs: "h-8 gap-1 px-2 text-xs [&_svg:not([class*='size-'])]:size-3",
        sm: "h-9 gap-1.5 px-3 text-sm [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-13 gap-2 px-6 text-lg",
        move: "h-full w-full min-w-0 justify-center gap-0.5 border-0 px-(--move-padding) text-(length:--move-text) leading-[1.05]",
        /** The one thing a screen asks for. */
        go: "min-h-14 px-7 text-(length:--read) leading-[1.4] font-[680] tracking-[-0.02em] md:min-h-15",
        /** One of the choices in an `ActionBar`. */
        bar: "min-h-14 w-full min-w-0 justify-center gap-0.5 border-0 px-4 py-2.5 text-(length:--read) leading-tight font-[680] tracking-[-0.02em] md:min-h-15 md:px-5.5 md:py-3.5",
        /** Inside, or next to, a line of text. The padding makes it easy to tap. */
        inline: "-my-2.5 h-auto border-0 px-0 py-2.5 text-[length:inherit] font-semibold tracking-[inherit]",
        text: "h-11 border-0 px-0 text-[0.9375rem] font-normal",
        icon: "size-11",
        "icon-xs": "size-8 [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-9",
        "icon-lg": "size-13",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
