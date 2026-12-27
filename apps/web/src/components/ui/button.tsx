import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-semibold whitespace-nowrap transition-colors select-none disabled:cursor-default disabled:text-faint aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-primary/85 disabled:bg-secondary",
        outline:
          "border-border bg-transparent hover:border-muted-foreground hover:bg-secondary aria-expanded:bg-secondary disabled:hover:border-border disabled:hover:bg-transparent",
        secondary:
          "border-border bg-secondary text-secondary-foreground hover:border-muted-foreground disabled:hover:border-border",
        ghost: "hover:bg-secondary aria-expanded:bg-secondary disabled:hover:bg-transparent",
        /** Takes money away, or stops something. Red belongs to the limit. */
        destructive:
          "border-brake text-brake hover:bg-brake hover:text-brake-foreground disabled:border-border disabled:hover:bg-transparent",
        link: "text-primary underline-offset-4 hover:underline",
        /** One of the keys along the bottom, or a quiet way to a detail. */
        quiet: "font-normal text-muted-foreground underline-offset-4 hover:underline",
        /** The drill about the limit. */
        line: "border-line bg-line font-extrabold text-line-foreground hover:bg-line/85",
        /** The drill the page suggests next. */
        next: "border-brake bg-brake font-extrabold text-brake-foreground hover:bg-brake/85",
        /** Starts an agent. */
        go: "bg-gain font-extrabold text-gain-foreground hover:bg-gain/85 disabled:bg-secondary",
        /** The end of a prompt. */
        prompt: "font-bold text-brake hover:bg-secondary disabled:hover:bg-transparent",
      },
      size: {
        default: "h-9 gap-2 px-3.5",
        xs: "h-6 gap-1 px-2 text-xs",
        sm: "h-8 gap-1.5 px-2.5",
        lg: "h-10 gap-2 px-4",
        xl: "h-12 gap-2.5 px-5",
        /** Inside a line of text, with room around it to tap. */
        inline: "-my-1.5 h-auto border-0 px-0 py-1.5 text-[length:inherit]",
        icon: "size-9",
        "icon-xs": "size-6",
        "icon-sm": "size-8",
        "icon-lg": "size-10",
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
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
