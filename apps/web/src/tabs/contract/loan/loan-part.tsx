interface LoanPartProps {
  readonly title: string;
  readonly text: React.ReactNode;
  readonly children?: React.ReactNode;
}

/** One subject about lending: what it is, then what you can do about it. */
export function LoanPart({ title, text, children }: LoanPartProps) {
  return (
    <section className="flex flex-col gap-2.5 border-b border-hair px-5 py-4 max-lg:px-3.5 max-lg:py-3 last:border-0">
      <h3 className="text-base font-semibold">{title}</h3>
      <div className="flex flex-col gap-2 text-pretty text-soft">{text}</div>
      {children && <div className="flex flex-col items-start gap-2.5">{children}</div>}
    </section>
  );
}
