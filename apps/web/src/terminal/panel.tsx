import { cn } from "@/lib/utils";

interface PanelProps extends Omit<React.ComponentProps<"section">, "title"> {
  readonly title: React.ReactNode;
  readonly note?: React.ReactNode;
  readonly area?: string;
  /** Its place in a row of steps. */
  readonly step?: string;
}

/** One box of the terminal, with its name on the left and what to know or do about it on the right. */
export function Panel({ title, note, area, step, className, children, ...props }: PanelProps) {
  return (
    <section data-area={area} className={cn("flex min-h-0 min-w-0 flex-col overflow-hidden border bg-card", className)} {...props}>
      <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 border-b border-hair px-5 gap-y-1 whitespace-nowrap max-lg:min-h-10.5 max-lg:px-3.5 max-lg:py-1.5 short:min-h-10">
        <h2 className="flex items-baseline gap-2.5 text-lg max-lg:text-base max-lg:font-semibold">
          {step && <span className="text-xs text-primary">{step}</span>}
          {title}
        </h2>
        {note && <div className="flex min-w-0 items-center gap-2 truncate text-xs text-muted-foreground">{note}</div>}
      </header>
      {children}
    </section>
  );
}

/** Text, or something small, inside a panel. */
export function PanelBody({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="panel-body" className={cn("min-h-0 flex-1 px-5 py-4 max-lg:px-3.5 max-lg:py-3 short:py-3", className)} {...props} />;
}

/** A part of a panel, below a line and with a name of its own. */
export function PanelPart({ title, note, className, children, ...props }: Omit<React.ComponentProps<"section">, "title"> & { readonly title: React.ReactNode; readonly note?: React.ReactNode }) {
  return (
    <section className={cn("border-t px-5 py-4 first:border-t-0 max-lg:px-3.5 max-lg:py-3 short:py-2.5", className)} {...props}>
      <h3 className="mb-2 flex items-center gap-2 text-base font-medium whitespace-nowrap short:mb-1 [&_svg]:size-4">
        {title}
        {note && <span className="ml-auto min-w-0 truncate text-xs font-normal text-muted-foreground">{note}</span>}
      </h3>
      {children}
    </section>
  );
}
