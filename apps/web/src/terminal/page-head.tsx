interface PageHeadProps {
  /** What the screen has to say first. */
  readonly title: React.ReactNode;
  readonly text: React.ReactNode;
  /** What to do from here. */
  readonly children?: React.ReactNode;
}

/** The first thing on a tab: what it is about in one line, what that means, and the way on. */
export function PageHead({ title, text, children }: PageHeadProps) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-heading text-balance">{title}</h1>
        <p className="mt-0.5 text-sm text-pretty text-soft">{text}</p>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2.5 max-lg:w-full">{children}</div>}
    </div>
  );
}
