import { cn } from "@/lib/utils";

interface PanelProps extends Omit<React.ComponentProps<"section">, "title"> {
  readonly title: React.ReactNode;
  readonly note?: React.ReactNode;
  readonly area?: string;
  /** The contract has just said no. */
  readonly refused?: boolean;
}

/** One box of the terminal, with its name on the left and what to know about it on the right. */
export function Panel({ title, note, area, refused = false, className, children, ...props }: PanelProps) {
  return (
    <section
      data-area={area}
      className={cn("flex min-h-0 min-w-0 flex-col overflow-hidden border bg-card", refused && "border-line", className)}
      {...props}
    >
      <header
        className={cn(
          "flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-b border-hair px-3.5 py-2 text-xs whitespace-nowrap",
          refused && "border-line bg-line text-line-foreground",
        )}
      >
        <h2 className={cn("font-bold tracking-[0.09em] uppercase", !refused && "text-title")}>{title}</h2>
        {note && <div className={cn("flex min-w-0 items-center gap-2 truncate", refused ? "font-bold" : "text-muted-foreground")}>{note}</div>}
      </header>
      {children}
    </section>
  );
}

/** Text, or something small, inside a panel. */
export function PanelBody({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="panel-body" className={cn("min-h-0 flex-1 px-3.5 py-3", className)} {...props} />;
}
