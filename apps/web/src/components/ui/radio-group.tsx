import { useId } from "react"
import { Radio as RadioPrimitive } from "@base-ui/react/radio"
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group"
import { cn } from "cn"

function RadioGroup({ className, ...props }: RadioGroupPrimitive.Props) {
  return (
    <RadioGroupPrimitive
      data-slot="radio-group"
      className={cn("grid w-full auto-rows-fr divide-y", className)}
      {...props}
    />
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
      <RadioPrimitive.Root data-slot="radio-group-item" aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`} className="sr-only" {...props} />
      <span id={`${id}-title`} className="text-headline tracking-[-0.02em] whitespace-nowrap font-stretch-[62%] group-has-data-checked/line:tracking-[-0.045em] group-has-data-checked/line:font-stretch-[112%] motion-safe:transition-[font-stretch] motion-safe:duration-200 md:group-has-data-checked/line:font-stretch-[125%]">
        {title}
      </span>
      <span id={`${id}-text`} className="text-pretty">{children}</span>
    </label>
  )
}

export { RadioGroup, RadioGroupLine }
