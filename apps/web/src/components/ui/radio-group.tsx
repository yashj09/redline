import { useId } from "react"
import { Radio as RadioPrimitive } from "@base-ui/react/radio"
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const radioGroupVariants = cva("grid w-full", {
  variants: {
    variant: {
      default: "gap-2",
      /** Choices as wide as the page, and equally tall where there is room. See `RadioGroupLine`. */
      lines: "divide-y md:auto-rows-fr",
    },
  },
  defaultVariants: {
    variant: "default",
  },
})

const radioGroupItemVariants = cva("group/radio-group-item peer", {
  variants: {
    variant: {
      default:
        "relative flex aspect-square size-4 shrink-0 rounded-full border border-input outline-none group-has-[:focus-visible]/field-label:ring-0 group-has-[:focus-visible]/field-label:not-data-checked:border-input after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 aria-invalid:aria-checked:border-primary dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground group-has-[:focus-visible]/field-label:data-checked:border-primary dark:data-checked:bg-primary",
      /** The line around it shows whether it is chosen. */
      line: "sr-only",
    },
  },
  defaultVariants: {
    variant: "default",
  },
})

function RadioGroup({
  className,
  variant = "default",
  ...props
}: RadioGroupPrimitive.Props & VariantProps<typeof radioGroupVariants>) {
  return (
    <RadioGroupPrimitive
      data-slot="radio-group"
      className={cn(radioGroupVariants({ variant }), className)}
      {...props}
    />
  )
}

function RadioGroupItem({
  className,
  variant = "default",
  ...props
}: RadioPrimitive.Root.Props & VariantProps<typeof radioGroupItemVariants>) {
  return (
    <RadioPrimitive.Root
      data-slot="radio-group-item"
      className={cn(radioGroupItemVariants({ variant }), className)}
      {...props}
    >
      <RadioPrimitive.Indicator
        data-slot="radio-group-indicator"
        className="flex size-4 items-center justify-center"
      >
        <span className="absolute top-1/2 left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary-foreground" />
      </RadioPrimitive.Indicator>
    </RadioPrimitive.Root>
  )
}

interface RadioGroupLineProps extends Omit<RadioPrimitive.Root.Props, "children"> {
  readonly title: string
  readonly children: React.ReactNode
}

/** A choice as wide as the page. The chosen one is set in the widest cut of the font. */
function RadioGroupLine({ title, children, className, ...props }: RadioGroupLineProps) {
  const id = useId()
  return (
    <label
      data-slot="radio-group-line"
      className={cn(
        "group/line grid cursor-pointer content-center gap-x-(--gap) gap-y-1 py-3.5 text-muted-foreground transition-colors hover:text-foreground has-focus-visible:outline-3 has-focus-visible:-outline-offset-3 has-focus-visible:outline-ring has-data-checked:text-foreground has-data-disabled:cursor-default has-data-disabled:hover:text-muted-foreground md:grid-cols-[minmax(0,1fr)_var(--side)] md:items-center md:py-0",
        className
      )}
    >
      <RadioGroupItem variant="line" aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`} {...props} />
      <span id={`${id}-title`} className="text-headline tracking-[-0.02em] whitespace-nowrap font-stretch-[62%] group-has-data-checked/line:tracking-[-0.045em] group-has-data-checked/line:font-stretch-[112%] motion-safe:transition-[font-stretch] motion-safe:duration-200 md:group-has-data-checked/line:font-stretch-[125%]">
        {title}
      </span>
      <span id={`${id}-text`} className="text-pretty">{children}</span>
    </label>
  )
}

export { RadioGroup, RadioGroupItem, RadioGroupLine }
