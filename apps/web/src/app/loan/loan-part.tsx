interface LoanPartProps {
  readonly title: string;
  readonly text: React.ReactNode;
  readonly children?: React.ReactNode;
}

/** One subject on the loan page: what it is on the left, what you can do on the right. */
export function LoanPart({ title, text, children }: LoanPartProps) {
  return (
    <section className="grid gap-x-(--gap) gap-y-4 border-b py-8 last:border-0 md:grid-cols-[minmax(0,1fr)_var(--side)]">
      <div className="flex max-w-[36em] flex-col gap-2.5">
        <h2 className="font-[680]">{title}</h2>
        <div className="flex flex-col gap-2.5 text-pretty">{text}</div>
      </div>
      <div className="flex flex-col items-start gap-3">{children}</div>
    </section>
  );
}
