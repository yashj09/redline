import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-semibold whitespace-nowrap transition-colors select-none disabled:cursor-default disabled:text-muted-foreground aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
  {
    variants: {
      variant: {
        /** What to do next. A screen has one. */
        default:
          "bg-primary font-bold text-primary-foreground hover:bg-primary/85 disabled:border-edge disabled:bg-transparent",
        outline:
          "border-input bg-transparent text-soft hover:border-muted-foreground hover:text-foreground aria-expanded:bg-secondary disabled:border-border disabled:hover:border-border",
        secondary:
          "border-border bg-secondary text-secondary-foreground hover:border-muted-foreground disabled:hover:border-border",
        ghost: "hover:bg-secondary aria-expanded:bg-secondary disabled:hover:bg-transparent",
        /** Takes money away, or stops something. Red belongs to the limit. */
        destructive:
          "border-brake text-brake hover:bg-brake hover:text-brake-foreground disabled:border-border disabled:hover:bg-transparent",
        link: "font-medium text-primary underline-offset-4 hover:underline",
        /** One of the keys along the bottom, or a quiet way to a detail. */
        quiet: "font-normal text-soft underline-offset-4 hover:underline",
        /** One of the three safety tests: to do, up next, and passed. */
        test: "border-input bg-transparent font-medium text-soft hover:border-muted-foreground hover:text-foreground disabled:border-hair disabled:hover:border-hair",
        next: "border-primary/70 bg-primary/10 font-medium text-foreground hover:bg-primary/20 disabled:border-edge",
        passed: "border-hair bg-transparent font-medium text-gain hover:border-muted-foreground disabled:text-gain disabled:hover:border-hair",
        /** The name of something folded away. */
        fold: "rounded-none border-0 text-foreground hover:bg-secondary focus-visible:-outline-offset-2",
        /** A line of a list that leads to more. */
        row: "border-0 border-b border-hair bg-transparent text-left font-normal text-soft hover:text-foreground focus-visible:-outline-offset-2 disabled:text-muted-foreground",
      },
      size: {
        /** As wide as its panel. */
        fold: "h-12 w-full justify-start gap-3 px-5 text-base max-lg:px-3.5 short:h-10",
        default: "h-9 gap-2 px-3.5",
        xs: "h-6 gap-1 px-2 text-xs",
        sm: "h-8 gap-1.5 px-2.5",
        lg: "h-10 gap-2 px-4",
        xl: "h-11 gap-4 px-4",
        /** One of a few that share a line. */
        test: "h-7 gap-1.5 px-2 text-xs max-lg:h-10",
        row: "w-full justify-between gap-3 rounded-none px-0 whitespace-normal",
        /** Inside a line of text, with room around it to tap. */
        inline: "-my-1.5 h-auto gap-1 border-0 px-0 py-1.5 text-[length:inherit]",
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
