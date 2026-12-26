interface BlockProps {
  readonly title: string;
  readonly text?: React.ReactNode;
  readonly children: React.ReactNode;
}

/** One task: what it is on the left, how to do it on the right. */
export function Block({ title, text, children }: BlockProps) {
  return (
    <section className="grid gap-x-12 gap-y-5 border-t-2 border-foreground py-7 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
      <div className="flex flex-col gap-2">
        <h3 className="text-heading">{title}</h3>
        {text && <p className="text-muted-foreground text-pretty">{text}</p>}
      </div>
      <div className="flex min-w-0 flex-col gap-5">{children}</div>
    </section>
  );
}

export function Facts({ children }: { readonly children: React.ReactNode }) {
  return <dl className="grid grid-cols-2 gap-x-8 gap-y-5 sm:grid-cols-3">{children}</dl>;
}

export function Fact({ label, children, note }: {
  readonly label: string;
  readonly children: React.ReactNode;
  readonly note?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-xl font-bold tracking-tight tabular-nums">{children}</dd>
      {note && <dd className="text-sm text-muted-foreground">{note}</dd>}
    </div>
  );
}
